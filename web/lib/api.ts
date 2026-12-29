// Sends a change to the server. Returns the new item if there is one, or an error to show.
export async function send<T>(
  method: string,
  url: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<{ data?: T; error?: string }> {
  try {
    const response = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = response.status === 204 ? undefined : await response.json();
    return response.ok ? { data } : { error: data?.error ?? 'Something went wrong.' };
  } catch {
    return { error: 'Something went wrong.' };
  }
}

export const moveNote = async (id: string, groupId: string | null) =>
  (await send('PATCH', `/api/notes/${id}`, { groupId })).error;
