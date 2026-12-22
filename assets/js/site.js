document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll("[data-year]").forEach((node) => {
    node.textContent = String(new Date().getFullYear());
  });

  // Explicit page-to-image map: every page banner receives an inline local image.
  const journalPagePath = window.location.pathname
    .replace(/index\.html$/i, "")
    .replace(/\/+$/, "") || "/";
  const journalPageSlug = journalPagePath.split("/").filter(Boolean).pop() || "home";
  const folder27PageImages = {
    "editorial-board": "11.jpg",
    "apply-for-editorial-board": "11.jpg",
    "editorial-workflow": "7.jpg",
    "guidelines": "2.jpg",
    "archives": "9.jpg",
    "submission-system": "8.jpg",
    "submission-process": "3.jpg",
    "peer-review": "3.jpg",
    "contact": "1.jpg",
    "accessibility": "6.jpg",
    "publication-ethics": "4.jpg",
    "open-access": "5.jpg",
    "image-credits": "10.jpg",
    "aims-scope": "2.jpg",
    "calls-for-papers": "5.jpg",
    "journal-policies": "4.jpg",
    "publication-workflow": "8.jpg",
    "system-capabilities": "6.jpg",
    "institution-registration": "7.jpg",
    "conference-management": "8.jpg",
    "notifications": "6.jpg",
    "privacy": "1.jpg",
    "terms": "1.jpg",
    "home": "9.jpg"
  };
  const journalPhoto = folder27PageImages[journalPageSlug] || "9.jpg";
  const journalPhotoPosition = ["2.jpg", "3.jpg", "8.jpg", "11.jpg"].includes(journalPhoto) ? "center 34%" : "center 46%";
  document.querySelectorAll("main .page-hero").forEach((hero) => {
    const imageUrl = "/27/" + journalPhoto;
    hero.style.backgroundImage =
      "linear-gradient(90deg,rgba(7,27,40,.91) 0%,rgba(8,31,45,.79) 54%,rgba(8,31,45,.67) 100%)," +
      "linear-gradient(0deg,rgba(5,23,35,.20),rgba(5,23,35,.06))," +
      'url("' + imageUrl + '")';
    hero.style.backgroundSize = "cover,cover,cover";
    hero.style.backgroundPosition = "center,center," + journalPhotoPosition;
    hero.style.backgroundRepeat = "no-repeat";
    hero.style.backgroundColor = "#102E49";
    hero.dataset.backgroundAsset = imageUrl;
  });
  const portalRoot = document.querySelector("main.portal-shell");
  if (portalRoot) {
    const portalImage = /editorial-application-received/.test(journalPagePath) ? "7.jpg" : "6.jpg";
    portalRoot.style.setProperty("--portal-background-image", 'url("/27/' + portalImage + '")');
    portalRoot.dataset.backgroundAsset = "/27/" + portalImage;
    const portalHeading = portalRoot.querySelector(":scope > .portal-heading");
    if (portalHeading) {
      const headingImage = portalImage === "6.jpg" ? "7.jpg" : portalImage;
      portalHeading.style.setProperty("--page-cover-image", 'url("/27/' + headingImage + '")');
      portalHeading.dataset.backgroundAsset = "/27/" + headingImage;
    }
  }

  const toggle = document.querySelector(".nav-toggle");
  const nav = document.querySelector("#primary-nav");
  const mobileQuery = window.matchMedia("(max-width: 1180px)");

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

  const inquiryForm = document.getElementById("author-inquiry-form");
  if (inquiryForm) {
    inquiryForm.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!inquiryForm.reportValidity()) return;

      const authorId = document.getElementById("inquiry-author-id")?.value.trim() || "Not supplied";
      const authorName = document.getElementById("inquiry-author-name")?.value.trim() || "";
      const question = document.getElementById("inquiry-question")?.value.trim() || "";
      const subject = `AEGIS author enquiry — ${authorId}`;
      const body = [
        `Author name: ${authorName}`,
        `Author / Paper ID: ${authorId}`,
        "",
        "Question:",
        question
      ].join("\n");
      const status = document.getElementById("inquiry-form-status");
      if (status) status.textContent = "Opening your email application with the enquiry details. The enquiry is not submitted or stored until you send the email.";
      window.location.href = `mailto:service@siteracademynorge.no?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    });
  }

  // Accessible field-level validation for both static and dynamically-created forms.
  const getControlMessage = (control) => {
    const validity = control.validity;
    if (!validity) return "Check this field and try again.";
    if (validity.valueMissing) return control.type === "checkbox" ? "Please confirm this before continuing." : "This field is required.";
    if (validity.typeMismatch && control.type === "email") return "Enter a valid email address, for example name@institution.org.";
    if (validity.typeMismatch && control.type === "url") return "Enter a complete website address, including https://.";
    if (validity.tooShort) return `Enter at least ${control.minLength} characters.`;
    if (validity.tooLong) return `Use no more than ${control.maxLength} characters.`;
    if (validity.patternMismatch) return control.title || "Use the requested format.";
    if (validity.badInput) return "Enter a valid value.";
    return "Check this field and try again.";
  };
  const errorHost = (control) => control.closest(".field,.field-check") || control.parentElement || control;
  const showFieldError = (control, text) => {
    if (!control || !control.setAttribute) return;
    if (!control.id) control.id = `aegis-field-${Math.random().toString(36).slice(2,9)}`;
    const host = errorHost(control);
    let error = [...host.querySelectorAll("[data-error-for]")].find((item) => item.dataset.errorFor === control.id);
    if (!error) {
      error = document.createElement("span");
      error.className = "field-error";
      error.dataset.errorFor = control.id;
      error.id = `${control.id}-error`;
      error.setAttribute("role", "alert");
      host.append(error);
    }
    error.textContent = text;
    control.setAttribute("aria-invalid", "true");
    const describedBy = new Set((control.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean));
    describedBy.add(error.id);
    control.setAttribute("aria-describedby", [...describedBy].join(" "));
  };
  const clearFieldError = (control) => {
    if (!control?.id) return;
    const host = errorHost(control);
    [...host.querySelectorAll("[data-error-for]")].find((item) => item.dataset.errorFor === control.id)?.remove();
    control.removeAttribute("aria-invalid");
    const describedBy = (control.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean)
      .filter((id) => id !== `${control.id}-error`);
    if (describedBy.length) control.setAttribute("aria-describedby", describedBy.join(" "));
    else control.removeAttribute("aria-describedby");
  };
  const isTextLike = (control) => control && !["hidden","submit","button","reset","checkbox","radio","file","password"].includes(control.type);
  const addFormSummary = (form, text) => {
    let summary = form.querySelector(":scope > .form-error-summary");
    if (!summary) {
      summary = document.createElement("div");
      summary.className = "form-error-summary";
      summary.setAttribute("role", "alert");
      summary.setAttribute("tabindex", "-1");
      form.prepend(summary);
    }
    summary.textContent = text;
  };
  document.addEventListener("invalid", (event) => {
    const control = event.target;
    if (!(control instanceof HTMLElement) || !("validity" in control)) return;
    showFieldError(control, getControlMessage(control));
    if (control.form) addFormSummary(control.form, "Please review the highlighted fields before continuing.");
  }, true);
  document.addEventListener("focusout", (event) => {
    const control = event.target;
    if (!(control instanceof HTMLElement) || !control.matches("input,textarea,select")) return;
    control.dataset.validationTouched = "true";
    const blankRequired = control.required && isTextLike(control) && !control.value.trim();
    if (!control.checkValidity() || blankRequired) showFieldError(control, blankRequired ? "This field cannot contain only spaces." : getControlMessage(control));
    else clearFieldError(control);
  });
  document.addEventListener("input", (event) => {
    const control = event.target;
    if (!(control instanceof HTMLElement) || !control.matches("input,textarea,select")) return;
    if (control.dataset.validationTouched === "true" || control.getAttribute("aria-invalid") === "true") {
      const blankRequired = control.required && isTextLike(control) && !control.value.trim();
      if (!control.checkValidity() || blankRequired) showFieldError(control, blankRequired ? "This field cannot contain only spaces." : getControlMessage(control));
      else clearFieldError(control);
    }
    const form = control.form;
    if (form && form.querySelectorAll("[aria-invalid=true]").length === 0) form.querySelector(":scope > .form-error-summary")?.remove();
  });
  document.addEventListener("change", (event) => {
    const control = event.target;
    if (!(control instanceof HTMLElement) || !control.matches("input,textarea,select")) return;
    if (control.dataset.validationTouched === "true" || control.getAttribute("aria-invalid") === "true") {
      if (control.checkValidity()) clearFieldError(control);
      else showFieldError(control, getControlMessage(control));
    }
  });
  document.addEventListener("submit", (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    const whitespaceOnly = [...form.querySelectorAll("input[required],textarea[required]")].find((control) =>
      isTextLike(control) && !control.value.trim()
    );
    if (whitespaceOnly) {
      event.preventDefault();
      event.stopImmediatePropagation();
      whitespaceOnly.dataset.validationTouched = "true";
      showFieldError(whitespaceOnly, "This field cannot contain only spaces.");
      addFormSummary(form, "Please complete the required information. Empty spaces are not accepted.");
      whitespaceOnly.focus();
      return;
    }
    form.querySelector(":scope > .form-error-summary")?.remove();
    if (form.id === "editorial-signup-form") {
      const button = form.querySelector('button[type="submit"]');
      if (button) { button.disabled = true; button.textContent = "Submitting application…"; }
    }
  }, true);

  // Organise the journal footer as an identity block followed by three clear navigation groups.
  const journalFooter = document.querySelector(".site-footer");
  const journalFooterGrid = journalFooter?.querySelector(".footer-grid");
  const footerIdentity = journalFooter?.querySelector(".footer-identity-column");
  const footerBrand = footerIdentity?.querySelector(".footer-brand");
  if (footerIdentity && footerBrand && !footerIdentity.querySelector(".footer-identity-copy")) {
    const identityCopy = document.createElement("div");
    identityCopy.className = "footer-identity-copy";
    let node = footerBrand.nextElementSibling;
    while (node) {
      const next = node.nextElementSibling;
      identityCopy.append(node);
      node = next;
    }
    footerIdentity.append(identityCopy);
  }
  if (journalFooterGrid && footerIdentity) {
    journalFooterGrid.querySelector(".footer-navigation")?.remove();
    const navigation = document.createElement("div");
    navigation.className = "footer-navigation";
    navigation.setAttribute("aria-label", "Journal navigation");
    const groups = [
      { title: "Explore", links: [["Aims & scope","/aims-scope/"],["Editorial board","/editorial-board/"],["Apply for Editorial Board","/apply-for-editorial-board/"],["Journal archives","/archives/"],["Author guidelines","/guidelines/"]] },
      { title: "Publish with AEGIS", links: [["Submission system","/submission-system/"],["Submission process","/submission-process/"],["Peer review","/peer-review/"],["Editorial workflow","/editorial-workflow/"],["Publication workflow","/publication-workflow/"]] },
      { title: "Policies & support", links: [["Journal policies","/journal-policies/"],["Publication ethics","/publication-ethics/"],["Open access","/open-access/"],["Accessibility","/accessibility/"],["Privacy","/privacy/"],["Terms","/terms/"],["Image credits","/image-credits/"],["Contact","/contact/"]] }
    ];
    for (const group of groups) {
      const section = document.createElement("section");
      section.className = "footer-nav-group";
      const heading = document.createElement("h2");
      heading.textContent = group.title;
      section.append(heading);
      const list = document.createElement("ul");
      for (const [label, href] of group.links) {
        const item = document.createElement("li");
        const link = document.createElement("a");
        link.href = href;
        link.textContent = label;
        item.append(link);
        list.append(item);
      }
      section.append(list);
      navigation.append(section);
    }
    footerIdentity.insertAdjacentElement("afterend", navigation);
    journalFooter.querySelector(".footer-essential-links")?.remove();
  }

});
