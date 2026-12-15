document.addEventListener("DOMContentLoaded", () => {
  const list = document.getElementById("image-credits-list");
  const note = document.getElementById("image-credits-note");
  if (!list || !note) return;

  let entries = [];
  try {
    const stored = JSON.parse(localStorage.getItem("aegisImageCreditsV1") || "[]");
    entries = Array.isArray(stored) ? stored.filter((item) =>
      item && typeof item.filePage === "string" && /^https:\/\/commons\.wikimedia\.org\//.test(item.filePage)
    ) : [];
  } catch {
    note.textContent = "Image details could not be read because browser storage is unavailable. Enable site storage and revisit the pages containing images.";
    return;
  }

  if (!entries.length) {
    note.textContent = "No image details have been recorded in this browser yet. Visit the symposium pages with images enabled, then return here using the same browser.";
    return;
  }

  const heading = document.createElement("p");
  heading.className = "muted";
  heading.textContent = `${entries.length} image record(s) saved on this device. The imagery is retrieved dynamically, so this list reflects pages visited in this browser.`;
  list.append(heading);

  entries.slice().reverse().forEach((entry) => {
    const card = document.createElement("article");
    card.className = "image-credit-card";
    const title = document.createElement("h3");
    title.textContent = entry.imageTitle || "Image";
    const context = document.createElement("p");
    context.className = "subtle";
    context.textContent = `Used on: ${entry.pageTitle || entry.page || "AEGIS website"}`;
    const artist = document.createElement("p");
    artist.textContent = entry.artist ? `Creator: ${entry.artist}` : "Creator: Not supplied in the image metadata.";
    const licence = document.createElement("p");
    licence.textContent = `Licence: ${entry.license || "Details unavailable"}`;
    const links = document.createElement("div");
    links.className = "image-credit-links";
    const source = document.createElement("a");
    source.href = entry.filePage;
    source.target = "_blank";
    source.rel = "noopener noreferrer";
    source.textContent = "View image record";
    links.append(source);
    if (entry.licenseUrl && /^https?:\/\//.test(entry.licenseUrl)) {
      const licenceLink = document.createElement("a");
      licenceLink.href = entry.licenseUrl;
      licenceLink.target = "_blank";
      licenceLink.rel = "noopener noreferrer";
      licenceLink.textContent = "Read licence";
      links.append(licenceLink);
    }
    card.append(title, context, artist, licence, links);
    list.append(card);
  });
});
