import { chromium } from "playwright";
import { spawn } from "node:child_process";

const port = 4173;
const base = `http://127.0.0.1:${port}`;
const server = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1"], {
  stdio: "ignore"
});

const routes = [
  "/", "/aims-scope/", "/archives/", "/calls-for-papers/", "/conference-management/",
  "/contact/", "/privacy/", "/apply-for-editorial-board/", "/editorial-application-received/", "/editorial-board/", "/editorial-workflow/",
  "/first-symposium-2027/", "/first-symposium-2027/call-for-papers/",
  "/first-symposium-2027/committee/", "/first-symposium-2027/contact/",
  "/first-symposium-2027/important-dates/", "/first-symposium-2027/institutions/",
  "/first-symposium-2027/presentation/", "/first-symposium-2027/programme/",
  "/first-symposium-2027/publication/", "/first-symposium-2027/review/",
  "/first-symposium-2027/submission/", "/first-symposium-2027/tracks/",
  "/guidelines/", "/image-credits/", "/institution-registration/", "/notifications/",
  "/open-access/", "/peer-review/", "/portal/", "/publication-ethics/",
  "/publication-workflow/", "/submission-process/", "/submission-system/",
  "/system-capabilities/", "/journal-policies/", "/journal-policies/apc-and-fees/",
  "/journal-policies/archiving-and-preservation/", "/journal-policies/complaints-and-appeals/",
  "/journal-policies/conflicts-of-interest/", "/journal-policies/corrections-and-retractions/",
  "/journal-policies/plagiarism-and-research-integrity/", "/journal-policies/ai-use-and-disclosure/",
  "/journal-policies/research-data-and-reproducibility/", "/journal-policies/copyright-and-licensing/",
  "/journal-policies/indexing-and-metrics/", "/journal-policies/editorial-independence/",
  "/accessibility/", "/terms/", "/404.html"
];

const failures = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForServer() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(base);
      if (response.ok) return;
    } catch {
      // The local server may need a moment to bind its port.
    }
    await sleep(250);
  }
  throw new Error("The local static server did not start.");
}

async function stubExternalServices(context) {
  // The mocked browser test represents the post-activation state after the owner
  // has enabled Cloud Storage App Check enforcement in Firebase Console.
  await context.route(`${base}/assets/js/firebase/config.js`, async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    const activated = source.replace(
      "FIREBASE_STORAGE_APP_CHECK_ENFORCED = false",
      "FIREBASE_STORAGE_APP_CHECK_ENFORCED = true"
    );
    return route.fulfill({ response, body: activated });
  });
  await context.route("https://commons.wikimedia.org/**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ query: { pages: [] } })
  }));
  await context.route(/^https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2\/\+esm(?:\?.*)?$/, (route) => route.fulfill({
    status: 200,
    contentType: "application/javascript",
    headers: { "access-control-allow-origin": "*" },
    body: "export function createClient(){throw new Error('Supabase should not initialise when placeholder settings are used');}"
  }));
  const firebaseModuleStubs = {
    "firebase-app.js": "export function initializeApp(config){return {options:config};} export function getApps(){return [];}",
    "firebase-auth.js": "export function getAuth(){return {};}",
    "firebase-firestore.js": "export function getFirestore(){return {};} export function collection(_db,path){return {path};} export function doc(reference){return {path:reference.path,id:'smoke-application-id'};} export async function setDoc(reference,data){window.__firebaseTest ||= {writes:[]}; window.__firebaseTest.writes.push({path:reference.path,data});} export function serverTimestamp(){return {__serverTimestamp:true};}",
    "firebase-functions.js": "export function getFunctions(){return {};}",
    "firebase-storage.js": "export function getStorage(){return {};} export function ref(storage,path){return {storage,path};} export async function uploadBytes(reference,file,metadata){window.__firebaseTest ||= {writes:[]}; window.__firebaseTest.uploads ||= []; window.__firebaseTest.uploads.push({path:reference.path,name:file.name,size:file.size,metadata}); return {ref:reference};}",
    "firebase-app-check.js": "export class ReCaptchaEnterpriseProvider{constructor(siteKey){this.siteKey=siteKey;}} export function initializeAppCheck(){return {};} export async function getToken(){window.__firebaseTest ||= {writes:[]}; window.__firebaseTest.tokenRequests=(window.__firebaseTest.tokenRequests||0)+1; return {token:'smoke-token'};}"
  };
  await context.route(/^https:\/\/www\.gstatic\.com\/firebasejs\/13\.5\.1\/[^?]+\.js$/, (route) => {
    const filename = new URL(route.request().url()).pathname.split("/").pop();
    return route.fulfill({
      status: firebaseModuleStubs[filename] ? 200 : 404,
      contentType: "application/javascript",
      headers: { "access-control-allow-origin": "*" },
      body: firebaseModuleStubs[filename] || ""
    });
  });
}

async function run() {
  await waitForServer();
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of [
      { width: 1365, height: 900, label: "desktop" },
      { width: 1024, height: 900, label: "tablet" },
      { width: 390, height: 844, label: "mobile" }
    ]) {
      const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
      await stubExternalServices(context);
      const page = await context.newPage();
      const localFailures = [];
      const runtimeErrors = [];

      page.on("pageerror", (error) => runtimeErrors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") runtimeErrors.push(message.text());
      });
      page.on("response", (response) => {
        if (response.url().startsWith(base) && response.status() >= 400) {
          localFailures.push(`${response.status()} ${response.url()}`);
        }
      });

      for (const route of routes) {
        await page.goto(base + route, { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(40);

        const title = await page.title();
        const headingCount = await page.locator("h1").count();
        if (route === "/apply-for-editorial-board/") {
          if (title !== "Join the AEGIS Editorial Board | AEGIS") failures.push(`${viewport.label}: editorial application page title is incorrect`);
          if (await page.locator("body.editorial-application-page").count() !== 1) failures.push(`${viewport.label}: recruitment page styling scope is missing`);
          if (await page.locator(".application-hero").count() !== 1) failures.push(`${viewport.label}: recruitment hero section is missing`);
          if (await page.locator(".application-contribution-card").count() !== 3) failures.push(`${viewport.label}: contribution information cards are missing`);
          if (await page.locator(".application-step-card").count() !== 2) failures.push(`${viewport.label}: the two-step acknowledgement and online application process is missing`);
          const acknowledgementLink = page.locator('a[href="/editorial%20board%20member%20acknowlegdement.docx"]');
          if (await acknowledgementLink.count() !== 1) failures.push(`${viewport.label}: acknowledgement template download link is missing`);
          if (await acknowledgementLink.getAttribute("download") !== "AEGIS-Editorial-Board-Acknowledgement-Form.docx") failures.push(`${viewport.label}: acknowledgement template download name is incorrect`);
          const googleFormFrame = page.locator('#editorial-google-form iframe[src="https://docs.google.com/forms/d/e/1FAIpQLSfpDiwjr-C2Gx_zGgu5tqUMWc2nCaAWH2sxF3asQGEaT7K9sA/viewform?embedded=true"]');
          if (await googleFormFrame.count() !== 1) failures.push(`${viewport.label}: official Google Forms iframe is missing or incorrect`);
          if (await googleFormFrame.getAttribute("height") !== "2655") failures.push(`${viewport.label}: Google Forms iframe height does not match the supplied embed`);
          const googleFormLinkCount = await page.locator('#editorial-google-form a[href="https://forms.gle/j3qPSc51GsaJQTcT9"]').count();
          if (googleFormLinkCount !== 1) failures.push(`${viewport.label}: direct Google Form respondent link is missing`);
          if (await page.locator('meta[property="og:image"]').getAttribute("content") !== "https://aegis.siteracademynorge.no/27/11.jpg") failures.push(`${viewport.label}: social preview image metadata is missing`);
          if (await page.locator('link[href*="fonts.googleapis.com/css2?family=Source"]').count() !== 1) failures.push(`${viewport.label}: editorial font stylesheet is missing`);
          if (await page.locator("#editorial-application-form, #app-full-name, #app-acknowledgement-file").count() !== 0) {
            failures.push(`${viewport.label}: retired Firebase application fields remain on the public application page`);
          }
          if (await page.locator('script[type="module"][src="/assets/js/editorial-application.js"]').count() !== 0) {
            failures.push(`${viewport.label}: retired Firebase editorial application module is still loaded`);
          }
        }
        if (route === "/editorial-board/" || route === "/contact/") {
          const visibleText = await page.locator("main").innerText();
          if (/Dr\.\s*Saju\s+Mohanan/i.test(visibleText)) failures.push(`${viewport.label} ${route}: former named Editor-in-Chief attribution must not appear`);
        }
        if (route === "/editorial-board/" && await page.locator('a[href="/apply-for-editorial-board/"]').count() === 0) failures.push(`${viewport.label}: Editorial Board page is missing the application link`);
        if (route.startsWith("/first-symposium-2027/") && !title.includes("International Mega Symposium 2027")) failures.push(`${viewport.label} ${route}: symposium title is not rebranded`);
        if (route === "/first-symposium-2027/" && (await page.locator("h1").innerText()).replace(/\s+/g, " ").trim() !== "International Mega Symposium 2027") {
          failures.push(`${viewport.label} symposium homepage: main heading is incorrect`);
        }
        if (route === "/first-symposium-2027/submission/" && await page.locator('a[href^="mailto:service@siteracademynorge.no"][href*="Paper%20Submission"]').count() === 0) {
          failures.push("symposium paper submission page is missing its email submission action");
        }
        if (route === "/first-symposium-2027/review/" && await page.locator('a[href^="mailto:service@siteracademynorge.no"][href*="Reviewer%20Interest"]').count() === 0) {
          failures.push("symposium reviewer page is missing its email interest action");
        }
        if (route === "/editorial-board/" && await page.locator('a[href^="mailto:"][href*="Editorial%20Board%20Interest"]').count() !== 0) {
          failures.push("AEGIS Editorial Board page must use the single public application route");
        }
        if (!title.trim()) failures.push(`${viewport.label} ${route}: title is empty`);
        if (headingCount !== 1) failures.push(`${viewport.label} ${route}: expected one H1, found ${headingCount}`);

        const journalCover = await page.evaluate(() => {
          const cover = document.querySelector("main .page-hero");
          const portal = document.querySelector("main.portal-shell");
          const portalBanner = portal?.querySelector(":scope > .portal-heading");
          return {
            pageAsset: cover?.dataset.backgroundAsset || "",
            pageBackground: cover ? getComputedStyle(cover).backgroundImage : "",
            portalAsset: portal?.dataset.backgroundAsset || "",
            portalBackground: portal ? getComputedStyle(portal).backgroundImage : "",
            portalBannerAsset: portalBanner?.dataset.backgroundAsset || "",
            portalBannerBackground: portalBanner ? getComputedStyle(portalBanner, "::before").backgroundImage : ""
          };
        });
        if (journalCover.pageAsset && (!journalCover.pageAsset.startsWith("/27/") || !journalCover.pageBackground.includes("/27/"))) {
          failures.push(viewport.label + " " + route + ": journal page banner is not using its assigned Folder 27 photo");
        }
        const requiredImageByRoute = {
          "/editorial-board/": "/27/11.jpg",
          "/apply-for-editorial-board/": "/27/11.jpg",
          "/guidelines/": "/27/2.jpg",
          "/archives/": "/27/9.jpg",
          "/submission-system/": "/27/8.jpg",
          "/contact/": "/27/1.jpg",
          "/accessibility/": "/27/6.jpg",
          "/publication-ethics/": "/27/4.jpg",
          "/open-access/": "/27/5.jpg",
          "/image-credits/": "/27/10.jpg"
        };
        if (requiredImageByRoute[route] && journalCover.pageAsset !== requiredImageByRoute[route]) {
          failures.push(viewport.label + " " + route + ": expected " + requiredImageByRoute[route] + " as the first-section background, found " + journalCover.pageAsset);
        }
        if (journalCover.portalAsset && (!journalCover.portalAsset.startsWith("/27/") || !journalCover.portalBackground.includes("/27/"))) {
          failures.push(viewport.label + " " + route + ": portal page background is not using a Folder 27 photo");
        }
        if (journalCover.portalBannerAsset && (!journalCover.portalBannerAsset.startsWith("/27/") || !journalCover.portalBannerBackground.includes("/27/"))) {
          failures.push(viewport.label + " " + route + ": portal heading banner is not using a Folder 27 photo");
        }

        const dimensions = await page.evaluate(() => ({
          viewport: document.documentElement.clientWidth,
          document: document.documentElement.scrollWidth,
          body: document.body.scrollWidth
        }));
        if (dimensions.document > dimensions.viewport + 1 || dimensions.body > dimensions.viewport + 1) {
          failures.push(`${viewport.label} ${route}: horizontal overflow (viewport ${dimensions.viewport}px, document ${dimensions.document}px, body ${dimensions.body}px)`);
        }

        const logo = page.locator(".brand-logo,.s-brand img").first();
        if (await logo.count()) {
          const dimensions = await logo.evaluate((img) => ({
            loaded: img.complete && img.naturalWidth > 0,
            height: img.getBoundingClientRect().height
          }));
          if (!dimensions.loaded) failures.push(`${viewport.label} ${route}: header wordmark did not load`);
          const minLogoHeight = viewport.label === "desktop" ? 80 : viewport.label === "tablet" ? 70 : 52;
          if (dimensions.height < minLogoHeight) failures.push(`${viewport.label} ${route}: header wordmark is smaller than the responsive minimum (${dimensions.height.toFixed(1)}px; expected at least ${minLogoHeight}px)`);
        }
        const footerLogo = page.locator(".site-footer .footer-logo,.s-footer .s-footer-identity img").first();
        if (await footerLogo.count()) {
          await footerLogo.scrollIntoViewIfNeeded();
          await footerLogo.evaluate((img) => img.decode().catch(() => undefined));
          const dimensions = await footerLogo.evaluate((img) => ({
            loaded: img.complete && img.naturalWidth > 0,
            height: img.getBoundingClientRect().height
          }));
          if (!dimensions.loaded) failures.push(`${viewport.label} ${route}: footer wordmark did not load`);
          const minFooterLogoHeight = viewport.label === "desktop" ? 66 : viewport.label === "tablet" ? 58 : 46;
          if (dimensions.height < minFooterLogoHeight) failures.push(`${viewport.label} ${route}: footer wordmark is smaller than the responsive minimum (${dimensions.height.toFixed(1)}px; expected at least ${minFooterLogoHeight}px)`);
        }

        const journalChrome = await page.evaluate(() => {
          const header = document.querySelector(".site-header");
          if (!header) return null;
          const nav = header.querySelector("#primary-nav");
          const toggle = header.querySelector(".nav-toggle");
          const footer = document.querySelector(".site-footer");
          const footerNavigation = footer?.querySelector(".footer-navigation");
          const footerGroups = [...(footerNavigation?.querySelectorAll(".footer-nav-group") || [])];
          const footerLinks = [...(footerNavigation?.querySelectorAll("a[href]") || [])].map((link) => link.getAttribute("href"));
          const brand = header.querySelector(".brand");
          const brandRight = brand?.getBoundingClientRect().right || 0;
          const navLeft = nav?.getBoundingClientRect().left || 0;
          return {
            navLinks: [...(nav?.querySelectorAll("a[href]") || [])].map((link) => link.getAttribute("href")),
            navDisplay: nav ? getComputedStyle(nav).display : "missing",
            toggleDisplay: toggle ? getComputedStyle(toggle).display : "missing",
            footerLinks,
            footerGroupCount: footerGroups.length,
            footerGroupTitles: footerGroups.map((group) => group.querySelector("h2")?.textContent || ""),
            footerNavigationVisible: !!footerNavigation && getComputedStyle(footerNavigation).display !== "none",
            footerColour: footer ? getComputedStyle(footer).backgroundColor : "missing",
            footerTextColour: footer?.querySelector(".footer-identity-copy p") ? getComputedStyle(footer.querySelector(".footer-identity-copy p")).color : "missing",
            footerLinkColour: footer?.querySelector(".footer-nav-group a") ? getComputedStyle(footer.querySelector(".footer-nav-group a")).color : "missing",
            footerBorderImage: footer ? getComputedStyle(footer).borderImageSource : "missing",
            identitySingleColumn: !!footer?.querySelector(".footer-identity-copy") && getComputedStyle(footer.querySelector(".footer-identity-copy")).gridTemplateColumns.split(" ").length === 1,
            identityCopyStructured: !!footer?.querySelector(".footer-identity-copy"),
            hasPrivacy: footerLinks.includes("/privacy/"),
            hasTerms: footerLinks.includes("/terms/"),
            hasAccessibility: footerLinks.includes("/accessibility/"),
            hasPublicationEthics: footerLinks.includes("/publication-ethics/"),
            hasOpenAccess: footerLinks.includes("/open-access/"),
            hasImageCredits: footerLinks.includes("/image-credits/"),
            hasContact: footerLinks.includes("/contact/"),
            portalLinksHidden: [...document.querySelectorAll('a[href^="/portal/"]')].every((link) => getComputedStyle(link).display === "none"),
            brandRight,
            navLeft
          };
        });
        if (journalChrome) {
          const expectedNav = ["/aims-scope/", "/editorial-board/", "/guidelines/", "/archives/", "/journal-policies/", "/first-symposium-2027/", "/contact/"];
          if (JSON.stringify(journalChrome.navLinks) !== JSON.stringify(expectedNav)) {
            failures.push(`${viewport.label} ${route}: journal header navigation is inconsistent`);
          }
          if (!journalChrome.portalLinksHidden) failures.push(`${viewport.label} ${route}: public editorial portal links are not hidden`);
          if (!journalChrome.footerNavigationVisible) failures.push(`${viewport.label} ${route}: grouped footer navigation is not visible`);
          if (journalChrome.footerGroupCount !== 3) failures.push(`${viewport.label} ${route}: expected three grouped footer navigation sections`);
          if (!journalChrome.identityCopyStructured) failures.push(`${viewport.label} ${route}: publisher identity details are not grouped`);
          if (journalChrome.footerColour !== "rgb(255, 255, 255)") failures.push(`${viewport.label} ${route}: journal footer background is not white`);
          if (journalChrome.footerTextColour !== "rgb(16, 46, 73)") failures.push(`${viewport.label} ${route}: journal footer identity text is not dark enough for a white background`);
          if (journalChrome.footerLinkColour !== "rgb(32, 56, 78)") failures.push(`${viewport.label} ${route}: journal footer links do not have strong contrast on white`);
          if (journalChrome.footerBorderImage !== "none") failures.push(`${viewport.label} ${route}: journal footer still has a decorative gradient border`);
          if (!journalChrome.identitySingleColumn) failures.push(`${viewport.label} ${route}: publisher identity details must stack in one column`);
          
          if (journalChrome.footerLinks.length < 15) failures.push(`${viewport.label} ${route}: expected grouped journal navigation links, found ${journalChrome.footerLinks.length}`);
          for (const [label, present] of [
            ["Privacy", journalChrome.hasPrivacy],
            ["Terms", journalChrome.hasTerms],
            ["Accessibility", journalChrome.hasAccessibility],
            ["Publication ethics", journalChrome.hasPublicationEthics],
            ["Open access", journalChrome.hasOpenAccess],
            ["Image licensing", journalChrome.hasImageCredits],
            ["Contact", journalChrome.hasContact]
          ]) if (!present) failures.push(`${viewport.label} ${route}: footer is missing ${label}`);
          if (viewport.label === "desktop") {
            if (journalChrome.navDisplay !== "flex" || journalChrome.toggleDisplay !== "none") {
              failures.push(`${viewport.label} ${route}: desktop navigation is not visible or mobile toggle is showing`);
            }
            if (journalChrome.brandRight >= journalChrome.navLeft) {
              failures.push(`${viewport.label} ${route}: brand and desktop navigation overlap`);
            }
          } else if (journalChrome.navDisplay !== "none" || journalChrome.toggleDisplay === "none") {
            failures.push(`${viewport.label} ${route}: responsive navigation should be collapsed behind its menu toggle`);
          }
        }
        if (route === "/") {
          const heroContrast = await page.evaluate(() => {
            const hero = document.querySelector(".home-hero");
            const title = hero?.querySelector("h1");
            const lead = hero?.querySelector(".hero-lead");
            const panel = hero?.querySelector(".home-identity-panel");
            const panelHeading = panel?.querySelector("h2");
            return {
              title: title ? getComputedStyle(title).color : "",
              lead: lead ? getComputedStyle(lead).color : "",
              panelBackground: panel ? getComputedStyle(panel).backgroundColor : "",
              panelHeading: panelHeading ? getComputedStyle(panelHeading).color : ""
            };
          });
          if (heroContrast.title !== "rgb(255, 255, 255)") failures.push(viewport.label + " homepage: hero heading is not white on the photo");
          if (heroContrast.lead !== "rgb(244, 247, 251)") failures.push(viewport.label + " homepage: hero supporting text is not high contrast");
          if (heroContrast.panelHeading !== "rgb(255, 255, 255)") failures.push(viewport.label + " homepage: identity panel heading is not white");
          if (!heroContrast.panelBackground.includes("rgba(5, 22, 36")) failures.push(viewport.label + " homepage: identity panel background is too transparent");

          const heroSlides = await page.evaluate(() => {
            const slides = [...document.querySelectorAll(".home-hero-slide")];
            return {
              count: slides.length,
              topics: slides.map(slide => slide.dataset.heroTopic),
              backgrounds: slides.map(slide => getComputedStyle(slide).backgroundImage),
              animation: slides[0] ? getComputedStyle(slides[0]).animationName : "missing"
            };
          });
          const expectedTopics = ["explainable-ai", "ai-cybersecurity", "ai-healthcare", "intelligent-systems"];
          const expectedImages = ["2.jpg", "4.jpg", "5.jpg", "6.jpg"];
          if (heroSlides.count !== 4) failures.push(viewport.label + " homepage: expected four hero image slides, found " + heroSlides.count);
          if (JSON.stringify(heroSlides.topics) !== JSON.stringify(expectedTopics)) {
            failures.push(viewport.label + " homepage: hero image topics are missing or out of order");
          }
          for (const image of expectedImages) {
            if (!heroSlides.backgrounds.some(background => background.includes(image))) {
              failures.push(viewport.label + " homepage: missing local hero background " + image);
            }
          }
          if (heroSlides.animation !== "aegisHeroImageFlow") failures.push(viewport.label + " homepage: hero images are not animated in sequence");
        }

        if (route.startsWith("/first-symposium-2027/")) {
          const eventContrast = await page.evaluate(() => {
            const hero = document.querySelector(".s-hero");
            const heading = hero?.querySelector(".s-hero-copy h1");
            const lead = hero?.querySelector(".s-hero-copy .s-lead");
            return {
              heading: heading ? getComputedStyle(heading).color : "",
              lead: lead ? getComputedStyle(lead).color : ""
            };
          });
          if (eventContrast.heading && eventContrast.heading !== "rgb(255, 255, 255)") failures.push(viewport.label + " " + route + ": symposium hero title is not white");
          if (eventContrast.lead && eventContrast.lead !== "rgb(240, 246, 249)") failures.push(viewport.label + " " + route + ": symposium hero lead is not high contrast");

          const eventCover = await page.evaluate(() => {
            const pageHero = document.querySelector(".s-page-hero");
            const homeHeroImage = document.querySelector(".s-hero-image");
            return {
              asset: (pageHero || homeHeroImage)?.dataset.imageSource || "",
              pageBackground: pageHero ? getComputedStyle(pageHero, "::before").backgroundImage : "",
              homeBackground: homeHeroImage ? getComputedStyle(homeHeroImage).backgroundImage : ""
            };
          });
          if (!eventCover.asset.startsWith("/27/")) failures.push(viewport.label + " " + route + ": symposium hero is not using a Folder 27 image");
          if (eventCover.pageBackground && !eventCover.pageBackground.includes("/27/")) failures.push(viewport.label + " " + route + ": symposium page banner does not use a local image");
          if (eventCover.homeBackground && !eventCover.homeBackground.includes("/27/")) failures.push(viewport.label + " " + route + ": symposium home hero does not use a local image");

          const eventFooter = await page.evaluate(() => {
            const footer = document.querySelector(".s-footer");
            const legalNav = footer?.querySelector(".s-footer-legal");
            const footerGrid = footer?.querySelector(".s-footer-grid");
            return {
              visible: !!legalNav && getComputedStyle(legalNav).display !== "none",
              links: [...(legalNav?.querySelectorAll("a[href]") || [])].map((link) => link.getAttribute("href")),
              centred: !!legalNav && legalNav.getBoundingClientRect().left > 0 &&
                legalNav.getBoundingClientRect().right <= window.innerWidth + 1,
              footerColour: footer ? getComputedStyle(footer).backgroundColor : "missing",
              footerTextColour: footer?.querySelector(".s-footer-identity strong") ? getComputedStyle(footer.querySelector(".s-footer-identity strong")).color : "missing",
              footerLinkColour: legalNav?.querySelector("a") ? getComputedStyle(legalNav.querySelector("a")).color : "missing",
              gridVisible: !!footerGrid && getComputedStyle(footerGrid).display !== "none",
              groupCount: footerGrid?.querySelectorAll(".s-footer-group").length || 0
            };
          });
          if (!eventFooter.visible) failures.push(`${viewport.label} ${route}: compact symposium footer navigation is not visible`);
          if (!eventFooter.centred) failures.push(`${viewport.label} ${route}: symposium footer links are not centred within the content width`);
          if (eventFooter.footerColour !== "rgb(255, 255, 255)") failures.push(`${viewport.label} ${route}: symposium footer background is not white`);
          if (eventFooter.footerTextColour !== "rgb(16, 46, 73)") failures.push(`${viewport.label} ${route}: symposium footer identity text is not dark enough for a white background`);
          if (eventFooter.footerLinkColour !== "rgb(32, 56, 78)") failures.push(`${viewport.label} ${route}: symposium footer links do not have strong contrast on white`);
          if (!eventFooter.gridVisible || eventFooter.groupCount !== 3) failures.push(`${viewport.label} ${route}: symposium footer must show three organized navigation groups`);
          if (eventFooter.links.length !== 6) failures.push(`${viewport.label} ${route}: expected six legal/policy links, found ${eventFooter.links.length}`);
        }
      }

      if (localFailures.length) failures.push(...localFailures.map((item) => `${viewport.label}: ${item}`));
      if (runtimeErrors.length) failures.push(...runtimeErrors.map((item) => `${viewport.label}: browser runtime error: ${item}`));

      if (viewport.label === "tablet") {
        await page.goto(base + "/", { waitUntil: "domcontentloaded" });
        const tabletToggle = page.locator(".nav-toggle");
        await tabletToggle.click();
        if (await tabletToggle.getAttribute("aria-expanded") !== "true" || !(await page.locator("#primary-nav").evaluate((n) => n.classList.contains("is-open")))) {
          failures.push("tablet journal navigation did not open or update aria-expanded");
        }
        await page.keyboard.press("Escape");
        if (await tabletToggle.getAttribute("aria-expanded") !== "false") failures.push("Escape did not close the tablet journal menu");
      }

      if (viewport.label === "mobile") {
        await page.goto(base + "/", { waitUntil: "domcontentloaded" });
        const journalToggle = page.locator(".nav-toggle");
        await journalToggle.click();
        if (await journalToggle.getAttribute("aria-expanded") !== "true" || !(await page.locator("#primary-nav").evaluate((n) => n.classList.contains("is-open")))) {
          failures.push("mobile journal navigation did not open or update aria-expanded");
        }
        await page.keyboard.press("Escape");
        if (await journalToggle.getAttribute("aria-expanded") !== "false") failures.push("Escape did not close the journal menu");

        await page.goto(base + "/first-symposium-2027/", { waitUntil: "domcontentloaded" });
        const symposiumToggle = page.locator(".s-toggle");
        await symposiumToggle.click();
        if (await symposiumToggle.getAttribute("aria-expanded") !== "true" || !(await page.locator(".s-nav").evaluate((n) => n.classList.contains("is-open")))) {
          failures.push("mobile symposium navigation did not open or update aria-expanded");
        }
        await page.setViewportSize({ width: 1365, height: 900 });
        try {
          await page.waitForFunction(() => {
            const toggle = document.querySelector(".s-toggle");
            const nav = document.querySelector(".s-nav");
            return toggle?.getAttribute("aria-expanded") === "false" && !nav?.classList.contains("is-open");
          }, { timeout: 2000 });
        } catch {
          failures.push("symposium navigation did not close when resizing to desktop");
        }
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForTimeout(100);
        if (await page.locator(".s-nav").evaluate((n) => n.classList.contains("is-open"))) {
          failures.push("symposium menu reopened unexpectedly after returning to mobile");
        }

        await page.goto(base + "/apply-for-editorial-board/", { waitUntil: "domcontentloaded" });
        if (await page.locator("#editorial-google-form").count() !== 1 ||
            await page.locator('a[href="/editorial%20board%20member%20acknowlegdement.docx"]').count() !== 1) {
          failures.push("mobile editorial application page is missing its Google Form area or acknowledgement download");
        }
        if (await page.locator("#editorial-signup-form").count() !== 0) {
          failures.push("retired FormSubmit editorial application must not appear on the portal route");
        }
        await page.goto(base + "/portal/", { waitUntil: "domcontentloaded" });
        await page.locator("#configuration-notice").waitFor({ state: "visible", timeout: 5000 });
        const declarations = [
          "#manuscript-funding", "#manuscript-conflicts", "#manuscript-ethics",
          "#manuscript-data", "#manuscript-ai", "#manuscript-contributions"
        ];
        for (const selector of declarations) {
          if (await page.locator(selector).count() !== 1) {
            failures.push(`portal: missing or duplicate author declaration field ${selector}`);
          }
        }
        if (await page.locator('#manuscript-form a[href="/privacy/"]').count() !== 1) {
          failures.push("portal: manuscript submission is missing its privacy notice link");
        }
      }

      await context.close();
    }

    // Exercise the reset-password route with an isolated, deterministic Supabase Auth stub.
    const resetContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await resetContext.route("**/assets/js/config.js", (route) => route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: `
        export const isSupabaseConfigured = true;
        export const supabase = {
          auth: {
            getSession: async () => ({ data: { session: { user: { id: "test-user" } } }, error: null }),
            updateUser: async ({ password }) => {
              globalThis.__aegisTestPassword = password;
              return { error: null };
            },
            signOut: async () => ({ error: null }),
            getUser: async () => ({ data: { user: null }, error: null })
          }
        };
      `
    }));
    const resetPage = await resetContext.newPage();
    const resetErrors = [];
    resetPage.on("pageerror", (error) => resetErrors.push(error.message));
    await resetPage.goto(base + "/portal/?mode=reset-password", { waitUntil: "domcontentloaded" });
    await resetPage.getByRole("heading", { name: "Choose a new password" }).waitFor({ state: "visible" });
    await resetPage.locator("#recovery-password").fill("Aegis-New-Test-Password-2026");
    await resetPage.locator("#recovery-password-confirm").fill("Aegis-New-Test-Password-2026");
    await resetPage.getByRole("button", { name: "Update password" }).click();
    await resetPage.getByRole("heading", { name: "Sign in" }).waitFor({ state: "visible" });
    const resetMessage = await resetPage.locator("#portal-message").textContent();
    const passwordUpdated = await resetPage.evaluate(() => globalThis.__aegisTestPassword === "Aegis-New-Test-Password-2026");
    if (!passwordUpdated) failures.push("password recovery did not call Supabase Auth with the confirmed new password");
    if (!resetMessage?.includes("Your password has been updated")) failures.push("password recovery did not show the success message");
    if (resetErrors.length) failures.push(...resetErrors.map((error) => "password recovery browser error: " + error));
    await resetContext.close();
  } finally {
    await browser.close();
  }
}

try {
  await run();
} catch (error) {
  failures.push(error.stack || error.message);
} finally {
  server.kill("SIGTERM");
}

if (failures.length) {
  console.error(`Browser smoke tests failed (${failures.length} issue(s)):`);
  for (const failure of failures) console.error(" - " + failure);
  process.exitCode = 1;
} else {
  console.log(`Browser smoke tests passed: ${routes.length} pages at desktop and mobile widths, navigation, branding, forms, and overflow checks.`);
}
