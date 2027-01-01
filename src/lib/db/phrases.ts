import { sql as neonSql } from './index'
import { cachedCatalog } from './cache'
import type { AppLocale } from '@/i18n/locales'
import { loadUsableOverlays } from './localizations'
import { localizePhrase, localizePhraseExample } from '@/lib/i18n/merge'

export interface PhraseView {
  id: string; english: string; translation?: string; partOfSpeech: string; scene: string; difficulty: string
  pronunciationTips: string; audioUrl: string | null; createdAt?: string | null; updatedAt?: string | null
}
export interface PhraseExampleView {
  id: number; title: string; desc: string; english: string; translation?: string; usage: string; audioUrl: string | null
  createdAt?: string | null; updatedAt?: string | null
}

function toPhrase(row: Record<string, any>): PhraseView {
  return {
    id: row.id, english: row.english, partOfSpeech: row.part_of_speech, scene: row.scene, difficulty: row.difficulty,
    pronunciationTips: row.pronunciation_tips, audioUrl: row.audio_url ?? null, createdAt: row.created_at ?? null, updatedAt: row.updated_at ?? null,
  }
}
function toExample(row: Record<string, any>): PhraseExampleView {
  return {
    id: Number(row.id), title: row.title, desc: row.desc, english: row.english, usage: row.usage, audioUrl: row.audio_url ?? null,
    createdAt: row.created_at ?? null, updatedAt: row.updated_at ?? null,
  }
}

async function loadPhrases(locale: AppLocale): Promise<PhraseView[]> {
  const raw = (await neonSql`SELECT * FROM phrases ORDER BY id`) as Record<string, any>[]
  const canonical = raw.map(toPhrase)
  const overlays = await loadUsableOverlays('phrase', canonical.map((p) => p.id), locale, new Map(canonical.map((p) => [p.id, p])))
  return canonical.map((p) => localizePhrase(p, locale, overlays.get(p.id)))
}
const cachedPhrases = cachedCatalog(['phrases'], loadPhrases)
export function getPhrases(locale: AppLocale): Promise<PhraseView[]> { return cachedPhrases(locale) }

export async function getPhraseDetail(id: string, locale: AppLocale): Promise<(PhraseView & { phraseExamples: PhraseExampleView[] }) | null> {
  const phrases = await getPhrases(locale)
  const phrase = phrases.find((p) => p.id === id)
  if (!phrase) return null
  const raw = (await neonSql`SELECT * FROM phrase_examples WHERE phrase_id = ${id} ORDER BY id`) as Record<string, any>[]
  const canonical = raw.map(toExample)
  // The overlay source hash binds to the canonical database row (including phrase_id).
  // `toExample` is the API view and intentionally omits that internal relation, so it
  // must never be fed back into the hash validator: doing so rejects every overlay.
  const overlays = await loadUsableOverlays(
    'phrase_example',
    raw.map((row) => String(row.id)),
    locale,
    new Map(raw.map((row) => [String(row.id), row])),
  )
  const examples = canonical.map((e) => localizePhraseExample(e, locale, overlays.get(String(e.id))))
  return { ...phrase, phraseExamples: examples }
}
