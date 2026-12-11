async function request(url, options) {
  return fetch(url, { credentials: "same-origin", ...options });
}

export async function adminFetch(url, options) {
  let response = await request(url, options);
  if (response.status !== 401) return response;

  const password = window.prompt("Enter the Quizify host password to continue:");
  if (password === null) return response;
  const login = await request("/api/admin/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!login.ok) return login;
  return request(url, options);
}
