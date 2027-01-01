// Reads what somebody sent to one of our services (its worker.ts).

/** The body as text, or null if it has more than `most` bytes. (Its length may be missing or a lie, so it is counted on the way.) */
export async function bodyOf(request: Request, most: number): Promise<string | null> {
  const decoder = new TextDecoder();
  let text = '',
    size = 0;
  if (!request.body) return text;
  for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > most) return null;
    text += decoder.decode(chunk, { stream: true });
  }
  return text;
}

/** What was sent, or null if that is too long or no JSON. */
export async function jsonOf(request: Request, most: number): Promise<unknown> {
  try {
    return JSON.parse((await bodyOf(request, most)) ?? 'null');
  } catch {
    return null;
  }
}
