export interface DictDefinition {
  pos: string;
  text: string;
}

export interface DictEntry {
  word: string;
  phonetic: string;
  definitions: DictDefinition[];
  /** Base lemma shown when the queried form is an inflected variant. */
  lemma?: string;
}

export interface DictLookupResponse {
  query: string;
  entry: DictEntry | null;
}
