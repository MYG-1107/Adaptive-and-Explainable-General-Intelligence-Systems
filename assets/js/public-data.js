import { supabase, isSupabaseConfigured } from "./config.js";

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const safeLink = (href, label) => {
  const a = el("a", "", label);
  a.href = href;
  return a;
};

async function loadBoard() {
  const target = document.querySelector("#editorial-board");
  if (!target || !isSupabaseConfigured || target.hasAttribute("data-static-editorial-board")) return;
  const { data, error } = await supabase.from("editorial_board_public")
    .select("id,full_name,academic_title,affiliation,country,research_specialization,orcid")
    .order("full_name");
  if (error) {
    target.replaceChildren(el("p", "muted", "Editorial board information is temporarily unavailable."));
    return;
  }
  target.replaceChildren();
  if (!data?.length) {
    target.append(el("p", "muted", "No additional board members have been appointed yet. New members will appear here after editorial approval and consent."));
    return;
  }
  data.forEach((member) => {
    const card = el("article", "board-card");
    card.append(el("h2", "", member.full_name));
    card.append(el("div", "board-role", [member.academic_title, member.affiliation].filter(Boolean).join(" · ") || "Editorial Board Member"));
    if (member.country) card.append(el("p", "", member.country));
    if (member.research_specialization) card.append(el("p", "", member.research_specialization));
    if (member.orcid) {
      const line = el("p");
      line.append(safeLink(`https://orcid.org/${encodeURIComponent(member.orcid.replace(/^https?:\/\/orcid\.org\//, ""))}`, "ORCID profile"));
      card.append(line);
    }
    target.append(card);
  });
}

async function loadPublications() {
  const latestTarget = document.querySelector("#latest-issue");
  const latestArticlesTarget = document.querySelector("#latest-articles");
  const archiveTarget = document.querySelector("#archive-list");
  if ((!latestTarget && !archiveTarget) || !isSupabaseConfigured) return;

  const { data: issues, error } = await supabase.from("published_issues_public")
    .select("issue_id,issue_number,issue_title,publication_date,volume_number,volume_title,articles")
    .order("publication_date", { ascending: false });
  if (error) {
    if (latestTarget) latestTarget.replaceChildren(el("p", "muted", "Publication information is temporarily unavailable."));
    if (archiveTarget) archiveTarget.replaceChildren(el("p", "muted", "Archive information is temporarily unavailable."));
    return;
  }
  const records = issues || [];
  if (latestTarget) {
    if (!records.length) latestTarget.replaceChildren(el("p", "muted", "No issues have been published yet."));
    else {
      const issue = records[0];
      latestTarget.replaceChildren(
        el("h3", "", `${issue.volume_title || `Volume ${issue.volume_number}`} · ${issue.issue_title || `Issue ${issue.issue_number}`}`),
        el("p", "", issue.publication_date ? new Date(issue.publication_date).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }) : "Publication date to be announced")
      );
    }
  }
  if (latestArticlesTarget) {
    latestArticlesTarget.replaceChildren();
    (records[0]?.articles || []).slice(0, 4).forEach((article) => {
      const card = el("article", "article-card");
      card.append(el("h3", "", article.title));
      card.append(el("p", "", [article.authors, article.pages ? `pp. ${article.pages}` : ""].filter(Boolean).join(" · ")));
      card.append(safeLink(article.landing_url || "/archives/", "View article"));
      latestArticlesTarget.append(card);
    });
  }
  if (archiveTarget) {
    archiveTarget.replaceChildren();
    if (!records.length) {
      archiveTarget.append(el("p", "muted", "No volumes or issues have been published yet."));
      return;
    }
    const grouped = new Map();
    records.forEach((issue) => {
      const key = `${issue.volume_number}|${issue.volume_title || ""}`;
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(issue);
    });
    grouped.forEach((volumeIssues) => {
      const first = volumeIssues[0];
      const volume = el("section", "archive-volume");
      volume.append(el("header", "", ""));
      volume.querySelector("header").append(el("h2", "", first.volume_title || `Volume ${first.volume_number}`));
      volumeIssues.forEach((issue) => {
        const row = el("div", "archive-issue");
        row.append(el("h3", "", `${issue.issue_title || `Issue ${issue.issue_number}`} · ${issue.publication_date || ""}`));
        const list = el("ul");
        (issue.articles || []).forEach((article) => {
          const li = el("li");
          li.append(safeLink(article.landing_url || "/archives/", article.title));
          if (article.authors) li.append(document.createTextNode(` — ${article.authors}`));
          list.append(li);
        });
        if (!issue.articles?.length) list.append(el("li", "muted", "Article records are being prepared."));
        row.append(list);
        volume.append(row);
      });
      archiveTarget.append(volume);
    });
  }
}

if (isSupabaseConfigured) {
  loadBoard();
  loadPublications();
}
