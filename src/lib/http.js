export async function requestJson(path, { method = "GET", body, signal } = {}) {
  const response = await fetch(path, {
    method,
    signal,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "请求失败，请稍后重试。");
  return result;
}

export async function requestFormData(path, { method = "POST", body, signal } = {}) {
  const response = await fetch(path, { method, signal, body });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error || "请求失败，请稍后重试。");
    error.details = result;
    throw error;
  }
  return result;
}
