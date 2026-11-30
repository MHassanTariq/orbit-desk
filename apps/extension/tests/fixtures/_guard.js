// Test-only: counts every way a form could be submitted.
window.__submits = 0;
document.addEventListener("submit", (e) => { window.__submits++; e.preventDefault(); }, true);
document.addEventListener("click", (e) => { const t = e.target.closest && e.target.closest('button[type="submit"], input[type="submit"]'); if (t) { window.__submits++; e.preventDefault(); } }, true);
for (const f of document.forms) { const s = f.submit, r = f.requestSubmit; f.submit = () => { window.__submits++; }; f.requestSubmit = () => { window.__submits++; }; }
document.addEventListener("keydown", (e) => { if (e.key === "Enter") window.__submits++; }, true);
