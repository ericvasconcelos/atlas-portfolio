(() => {
  const queryTheme = new URLSearchParams(window.location.search).get("ui_theme");
  const savedTheme = document.cookie
    .split(";")
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith("atlas_theme="))
    ?.slice("atlas_theme=".length);
  const theme = queryTheme === "light" || queryTheme === "dark"
    ? queryTheme
    : savedTheme;

  if (theme === "light" || theme === "dark") {
    document.documentElement.dataset.atlasTheme = theme;
    document.documentElement.style.colorScheme = theme;
  }
})();
