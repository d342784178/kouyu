/** Minimal translator contract shared by pure domain modules, API routes and client components. */
export type TextValue = string | number
export type TextValues = Record<string, TextValue>
export type TextTranslator = (key: string, values?: TextValues) => string
