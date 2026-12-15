document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll("[data-year]").forEach((node) => {
    node.textContent = String(new Date().getFullYear());
  });
  const toggle = document.querySelector(".nav-toggle");
  const nav = document.querySelector("#primary-nav");
  if (toggle && nav) {
    toggle.addEventListener("click", () => {
      const expanded = toggle.getAttribute("aria-expanded") === "true";
      toggle.setAttribute("aria-expanded", String(!expanded));
      nav.classList.toggle("is-open", !expanded);
    });
  }

  if (window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const orbit = document.createElement("span");
    orbit.className = "cursor-orbit";
    orbit.setAttribute("aria-hidden", "true");
    document.body.append(orbit);

    let frame = 0;
    let x = 0;
    let y = 0;
    document.addEventListener("pointermove", (event) => {
      x = event.clientX;
      y = event.clientY;
      if (!frame) {
        frame = requestAnimationFrame(() => {
          orbit.style.left = `${x}px`;
          orbit.style.top = `${y}px`;
          orbit.classList.add("is-visible");
          frame = 0;
        });
      }
    }, { passive: true });

    document.addEventListener("pointerover", (event) => {
      orbit.classList.toggle("is-active", Boolean(event.target.closest("a, button, input, textarea, select")));
    });
    document.documentElement.addEventListener("pointerleave", () => orbit.classList.remove("is-visible"));
    document.documentElement.addEventListener("pointerenter", () => orbit.classList.add("is-visible"));
  }
});
