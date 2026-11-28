/**
 * Safely perform a client fetch and parse JSON responses without throwing on
 * network failures, HTML error pages, or malformed JSON payloads.
 */
export async function fetchJson(url, options) {
  let res;
  try {
    res = await fetch(url, options);
  } catch (err) {
    if (err?.name === 'AbortError') {
      return { ok: false, aborted: true, status: 0, error: null, data: null };
    }
    return {
      ok: false,
      aborted: false,
      status: 0,
      error: 'Network error. Please check your connection and try again.',
      data: null,
    };
  }

  let data = null;
  try {
    const text = await res.text();
    data = text ? JSON.parse(text) : null;
  } catch {
    return {
      ok: false,
      aborted: false,
      status: res.status,
      error: res.ok
        ? 'Received an unexpected response from the server.'
        : `Server error (${res.status}). Please try again.`,
      data: null,
    };
  }

  if (!res.ok) {
    const message =
      data && typeof data.error === 'string' && data.error.trim()
        ? data.error
        : `Request failed (${res.status}). Please try again.`;
    return { ok: false, aborted: false, status: res.status, error: message, data };
  }

  return { ok: true, aborted: false, status: res.status, error: null, data };
}
