document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll("[data-year]").forEach((node) => {
    node.textContent = String(new Date().getFullYear());
  });

  const toggle = document.querySelector(".nav-toggle");
  const nav = document.querySelector("#primary-nav");
  const mobileQuery = window.matchMedia("(max-width: 900px)");

  const setMenuOpen = (open) => {
    if (!toggle || !nav) return;
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "Close navigation menu" : "Open navigation menu");
    nav.classList.toggle("is-open", open);
  };

  if (toggle && nav) {
    toggle.setAttribute("aria-label", "Open navigation menu");

    toggle.addEventListener("click", () => {
      const isOpen = toggle.getAttribute("aria-expanded") === "true";
      setMenuOpen(!isOpen);
    });

    nav.addEventListener("click", (event) => {
      if (event.target.closest("a") && mobileQuery.matches) setMenuOpen(false);
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") {
        setMenuOpen(false);
        toggle.focus();
      }
    });

    document.addEventListener("pointerdown", (event) => {
      if (!mobileQuery.matches || toggle.getAttribute("aria-expanded") !== "true") return;
      if (!nav.contains(event.target) && !toggle.contains(event.target)) setMenuOpen(false);
    });

    const resetAtDesktop = () => {
      if (!mobileQuery.matches) setMenuOpen(false);
    };
    if (mobileQuery.addEventListener) {
      mobileQuery.addEventListener("change", resetAtDesktop);
    } else {
      window.addEventListener("resize", resetAtDesktop, { passive: true });
    }
  }

  // Mark the current navigation destination for screen readers.
  const normalizePath = (path) => path.replace(/index\.html$/, "").replace(/\/$/, "") || "/";
  const currentPath = normalizePath(window.location.pathname);
  document.querySelectorAll("#primary-nav a[href]").forEach((link) => {
    try {
      const url = new URL(link.href, window.location.origin);
      const linkPath = normalizePath(url.pathname);
      if (url.origin === window.location.origin && linkPath === currentPath) {
        link.setAttribute("aria-current", "page");
      } else if (link.getAttribute("aria-current") === "page") {
        link.removeAttribute("aria-current");
      }
    } catch {
      // Ignore malformed navigation links without interrupting the page.
    }
  });
});
