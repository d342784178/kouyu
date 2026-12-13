"""把 ECDICT 裁剪成项目词库（vocabulary 表的直接数据源）。

口径（v2，按第一性原理重定）：

    词库 = 项目语料里真实出现的词 ∪ 带 ielts 标签的词 ∪ BNC 前 3000 名（含并列）

为什么必须并入「语料词」：v1 只取 ielts ∪ BNC3000，实测对项目真实语料
（qa_pairs / phrases / phrase_examples / 练习题 / 场景描述，5851 句、51292 token）
的 token 覆盖率只有 76.99%——每四个词就有一个点不开。缺的恰恰是最常被点的
功能词：i / is / am / are / me / them / was / were / had / did / been / got。
原因是 ECDICT 里这些词的 bnc 排名很靠后（is 的 bnc 是 24648，I 是 4624），
既进不了 BNC 前 3000，也没有 ielts 标签，于是被规则整体漏掉。
并入语料词后 token 覆盖率 98.4%，剩 0.31% 是 didn / thatll 这类口语缩写，
ECDICT 本身就没有，交给 AI 现场释义兜底。

「BNC 前 3000 名」按并列处理：取第 3000 行的 bnc 值作阈值，所有排名不大于它的
词条都算入选。若直接写 bnc <= 3000，会把 3001–3050 这批与边界并列的词
（cousin / swim / potato / pray / ultimate）整批丢掉——排名数字是行号式的，
同一名次上常有多条，按数值截断等于随机丢一半。

主键用 sw（去非字母数字转小写），与 src/lib/vocab/tokenize.ts 的 normalizeKey 一致——
分词器算出的 lookupKey 能直接当 vocabulary.id 查，中间不需要任何映射表。

同一 sw 命中多行时的取舍顺序：带 ielts 标签 > 有 bnc 排名且更小 > 有中文释义 > 有音标。
理由：这四项决定了词卡能不能看、先看哪个义项；行数不增加，只是选一条最该展示的。
"""
import csv, re, json, os

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, '..', '..', '..', 'temp', 'ecdict.csv')
CORPUS = os.path.join(HERE, '..', '..', '..', 'temp', 'vocab-corpus.json')
OUT = os.path.join(HERE, '..', 'data', 'vocab_ielts_bnc3000.jsonl')

BNC_TOP_N = 3000


def norm(w: str) -> str:
    """与 tokenize.ts 的 normalizeKey 完全同构：去非字母数字、转小写。"""
    return re.sub(r'[^a-z0-9]', '', (w or '').lower())


def as_int(v):
    v = (v or '').strip()
    return int(v) if v.isdigit() else 0


def corpus_keys() -> set:
    """项目语料里的 distinct 归一化键。

    缺失时直接失败，不返回空集：空集会让口径静默退化成「ielts ∪ BNC3000」，
    产出少 1500+ 行、覆盖率从 98.4% 掉回 77%，而脚本以 WROTE n 正常退出——
    这种降级在产物里看不出来，只有重跑的人会拿到一份残缺词表还以为成功了。
    """
    if not os.path.exists(CORPUS):
        raise SystemExit(
            f'缺少语料输入：{CORPUS}\n'
            这个文件不在版本库里（temp/ 已 gitignore），需要先用 '
            'temp/vocab-corpus-dump.mjs 从数据库导出。\n'
            没有它词表会少掉 is/am/are/me/were 等高频词，覆盖率从 98.4% 掉回 77%。'
        )
    with open(CORPUS, encoding='utf-8') as f:
        sentences = json.load(f)
    keys = set()
    for s in sentences:
        for m in re.findall(r"[A-Za-z][A-Za-z'\u2019\-]*", s):
            k = norm(m)
            if k:
                keys.add(k)
    return keys


def rank(row) -> tuple:
    """越小越优先：ielts 标签 > 有 bnc 排名 > 排名靠前 > 有中文释义 > 有音标。"""
    tags = (row.get('tag') or '').lower().split()
    bnc = as_int(row.get('bnc'))
    return (
        0 if 'ielts' in tags else 1,
        0 if bnc > 0 else 1,
        bnc if bnc > 0 else 10 ** 9,
        0 if (row.get('translation') or '').strip() else 1,
        0 if (row.get('phonetic') or '').strip() else 1,
    )


def bnc_cutoff() -> int:
    """第 BNC_TOP_N 行的 bnc 值（含并列时的阈值）。"""
    ranks = []
    with open(SRC, encoding='utf-8', newline='') as f:
        for row in csv.DictReader(f):
            b = as_int(row.get('bnc'))
            if b > 0:
                ranks.append(b)
    ranks.sort()
    return ranks[min(BNC_TOP_N, len(ranks)) - 1]


def main() -> None:
    want = corpus_keys()
    cutoff = bnc_cutoff()
    best = {}
    with open(SRC, encoding='utf-8', newline='') as f:
        for row in csv.DictReader(f):
            k = norm(row.get('word'))
            if not k:
                continue
            tags = (row.get('tag') or '').lower().split()
            bnc = as_int(row.get('bnc'))
            if not ('ielts' in tags or (0 < bnc <= cutoff) or (k in want)):
                continue
            cur = best.get(k)
            if cur is None or rank(row) < rank(cur):
                best[k] = row

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    n = n_ielts = n_phonetic = n_corpus = 0
    with open(OUT, 'w', encoding='utf-8') as o:
        for k, r in sorted(best.items()):
            word = (r.get('word') or '').strip()
            if not word:
                continue
            tags = (r.get('tag') or '').lower().split()
            obj = {
                'id': k,
                'word': word,
                'type': 'phrase' if ' ' in word else 'word',
                'phonetic': (r.get('phonetic') or '').strip() or None,
                'phoneticUs': None,            # ECDICT 只有一套音标，美音留给 TTS/后续补
                'translation': (r.get('translation') or '').strip() or None,
                'definition': (r.get('definition') or '').strip() or None,
                'examples': [],
                'frequency': as_int(r.get('frq')),
                'bnc': as_int(r.get('bnc')),
                'collins': as_int(r.get('collins')) or None,
                'oxford': (r.get('oxford') or '').strip() == '1',
                'exchange': (r.get('exchange') or '').strip() or None,
                'tags': tags,
                'isIelts': 'ielts' in tags,
                'source': 'ecdict',
            }
            o.write(json.dumps(obj, ensure_ascii=False) + '\n')
            n += 1
            n_ielts += int(obj['isIelts'])
            n_phonetic += int(bool(obj['phonetic']))
            n_corpus += int(k in want)
    print(f'bnc_cutoff={cutoff} corpus_keys={len(want)} | WROTE {n} (ielts {n_ielts}, corpus-hit {n_corpus}, phonetic {n_phonetic}) -> {OUT}')


if __name__ == '__main__':
    main()
