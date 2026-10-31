/**
 * Anonymous numbers for the public repo pages: a random id this browser made
 * itself (no account, no IP) and where the visit came from (?ref=linkedin, or
 * the referring site). Blocked storage: no id, the page works the same.
 */
const ID_KEY = "synapse.visitor";
const REF_KEY = "synapse.ref";

export function visitorHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  try {
    let id = localStorage.getItem(ID_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(ID_KEY, id);
    }
    headers["x-synapse-visitor"] = id;
  } catch {
    // Private mode: anonymous without an id.
  }
  try {
    const fromUrl = new URLSearchParams(window.location.search).get("ref");
    if (fromUrl) sessionStorage.setItem(REF_KEY, fromUrl.slice(0, 60));
    const ref = sessionStorage.getItem(REF_KEY);
    if (ref) headers["x-synapse-ref"] = ref;
  } catch {
    // No ref.
  }
  return headers;
}
