const API = 'https://api.rotur.dev';

async function getJson(url) {
  const res = await fetch(url, {
    headers: { accept: 'application/json', 'user-agent': 'chattables/1.0' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return { ok: false, status: res.status };
  return { ok: true, data: await res.json() };
}

export async function fetchProfile(username) {
  const result = await getJson(`${API}/profile?name=${encodeURIComponent(username)}`);
  if (!result.ok || !result.data || !result.data.username) return null;
  return result.data;
}

export async function verifyValidator(validator, appId) {
  if (!validator || !appId) return { valid: false, code: 'not_configured', error: 'Rotur sign-in is not configured.' };
  const url = `${API}/v3/validators/verify?v=${encodeURIComponent(validator)}&key=${encodeURIComponent(appId)}`;
  try {
    const res = await fetch(url, {
      headers: { accept: 'application/json', 'user-agent': 'chattables/1.0' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { valid: false, code: 'check_failed', error: 'Rotur could not be reached. Try again.' };
    return await res.json();
  } catch {
    return { valid: false, code: 'check_failed', error: 'Rotur could not be reached. Try again.' };
  }
}

export function roturStatus() {
  return { appId: null };
}
