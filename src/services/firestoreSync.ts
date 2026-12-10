/**
 * Firebase Firestore Spark 免费层轻量持久化客户端（零额外依赖，使用 REST API）
 * 配置 .env 中的 VITE_FIREBASE_PROJECT_ID 与 VITE_FIREBASE_API_KEY 后自动启用云存档，
 * 未配置时静默退回 localStorage，不影响本地运行。
 */

const PROJECT_ID = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_FIREBASE_PROJECT_ID || '';
const API_KEY = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_FIREBASE_API_KEY || '';

export const isFirestoreConfigured = Boolean(PROJECT_ID && API_KEY);

let cachedAuth: { uid: string; idToken: string } | null = null;

async function ensureAnonymousAuth(): Promise<{ uid: string; idToken: string } | null> {
  if (!isFirestoreConfigured) return null;
  if (cachedAuth) return cachedAuth;
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${encodeURIComponent(API_KEY)}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }) }
    );
    if (!res.ok) return null;
    const data = await res.json();
    cachedAuth = { uid: data.localId, idToken: data.idToken };
    return cachedAuth;
  } catch {
    return null;
  }
}

export async function saveProfileToCloud(payload: { profile: unknown; soulAccount: unknown }): Promise<boolean> {
  const auth = await ensureAnonymousAuth();
  if (!auth) return false;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/profiles/${auth.uid}`;
    const res = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.idToken}` },
      body: JSON.stringify({
        fields: {
          profile: { stringValue: JSON.stringify(payload.profile) },
          soulAccount: { stringValue: JSON.stringify(payload.soulAccount) },
          updatedAt: { integerValue: String(Date.now()) },
        },
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
