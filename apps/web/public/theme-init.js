// Applies the saved theme before first paint to avoid a flash. Kept as a file (not inline) so the
// Content-Security-Policy can forbid inline scripts.
(function () {
  try {
    var t = localStorage.getItem('lf.theme') || 'system';
    var dark =
      t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (dark) document.documentElement.classList.add('dark');
  } catch {
    /* storage unavailable */
  }
})();
