// Read just the selected key. No dotenv execution, interpolation or logging.
export function readOpenAIKey(text: string): string | null {
  const matches = [
    ...text.matchAll(
      /^[ \t]*(?:export[ \t]+)?(?:OPENAI_API_KEY|OpenAIKey)[ \t]*=[ \t]*(["']?)(sk-[a-zA-Z0-9_-]{12,})\1[ \t]*(?:#.*)?$/gm,
    ),
  ];
  if (matches.length !== 1 || matches[0][2].startsWith('sk-ant-')) return null;
  return matches[0][2];
}
