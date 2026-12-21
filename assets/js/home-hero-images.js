(() => {
  "use strict";

  const slides = [...document.querySelectorAll(".home-hero-slide[data-hero-topic][data-hero-query]")];
  if (!slides.length) return;

  const API = "https://commons.wikimedia.org/w/api.php";
  const creditKey = "aegisImageCreditsV1";

  function plainText(value) {
    return String(value || "")
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&#160;/g, " ")
      .replace(/&amp;/gi, "&")
      .replace(/\s+/g, " ")
      .trim();
  }

  function isReusableLicence(value) {
    const licence = plainText(value).toLowerCase();
    const recognised = /cc\s*by|cc\s*0|cc0|public domain|gfdl/.test(licence);
    const restricted = /non.?commercial|\bnc\b|no.?derivatives|\bnd\b|fair.?use|non.?free/.test(licence);
    return recognised && !restricted;
  }

  function rememberLicence(info, topic) {
    if (!info?.filePage) return;
    const entry = {
      page: location.pathname,
      pageTitle: document.title,
      imageTitle: info.title || topic,
      artist: info.artist || "",
      license: info.license || "Licence details unavailable",
      licenseUrl: info.licenseUrl || info.filePage,
      filePage: info.filePage
    };
    try {
      const current = JSON.parse(localStorage.getItem(creditKey) || "[]");
      const entries = Array.isArray(current) ? current : [];
      const filtered = entries.filter(item => !(item.filePage === entry.filePage && item.page === entry.page));
      filtered.push(entry);
      localStorage.setItem(creditKey, JSON.stringify(filtered.slice(-100)));
    } catch (error) {
      console.warn("AEGIS image-credit details could not be cached in this browser.", error);
    }
  }

  async function findCommonsImage(query) {
    const params = new URLSearchParams({
      action: "query",
      generator: "search",
      gsrsearch: query + " filetype:bitmap",
      gsrnamespace: "6",
      gsrlimit: "18",
      prop: "imageinfo",
      iiprop: "url|extmetadata",
      iiurlwidth: "1800",
      format: "json",
      origin: "*"
    });
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 9000);
    try {
      const response = await fetch(API + "?" + params.toString(), {
        headers: {
          Accept: "application/json",
          "Api-User-Agent": "AEGIS-Journal/1.0 (https://aegis.siteracademynorge.no/; service@siteracademynorge.no)"
        },
        signal: controller.signal
      });
      if (!response.ok) throw new Error("Wikimedia Commons returned " + response.status);
      const data = await response.json();
      const pages = Object.values(data.query?.pages || {});
      for (const page of pages) {
        const image = page.imageinfo?.[0];
        const metadata = image?.extmetadata || {};
        const license = plainText(metadata.LicenseShortName?.value);
        const url = image?.thumburl || image?.url;
        if (!url || !/^https:\/\//i.test(url) || !isReusableLicence(license)) continue;
        const fileTitle = page.title || "";
        const filePage = image.descriptionurl ||
          ("https://commons.wikimedia.org/wiki/" + encodeURIComponent(fileTitle).replace(/%3A/gi, ":").replace(/%20/g, "_"));
        return {
          url,
          title: plainText(fileTitle.replace(/^File:/i, "")),
          filePage,
          artist: plainText(metadata.Artist?.value || metadata.Credit?.value),
          license,
          licenseUrl: metadata.LicenseUrl?.value || filePage
        };
      }
      return null;
    } finally {
      window.clearTimeout(timeoutId);
    }
  }

  async function loadSlide(slide) {
    const topic = slide.dataset.heroTopic || "AEGIS research";
    const query = slide.dataset.heroQuery || topic;
    try {
      const info = await findCommonsImage(query);
      if (!info) {
        slide.dataset.imageStatus = "unavailable";
        return;
      }
      slide.style.backgroundImage = 'url("' + info.url.replace(/"/g, "%22") + '")';
      slide.dataset.imageSource = info.filePage;
      slide.dataset.imageStatus = "ready";
      slide.classList.add("is-ready");
      rememberLicence(info, topic);
    } catch (error) {
      slide.dataset.imageStatus = "unavailable";
      console.warn("AEGIS homepage image unavailable for " + topic + ".", error);
    }
  }

  // Commons asks clients to avoid bursts; fetch each subject in sequence.
  (async () => {
    for (const slide of slides) await loadSlide(slide);
  })();
})();