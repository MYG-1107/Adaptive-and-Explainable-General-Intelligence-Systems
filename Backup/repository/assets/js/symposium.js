document.addEventListener("DOMContentLoaded",()=>{
  document.querySelectorAll("[data-year]").forEach(node=>{node.textContent=String(new Date().getFullYear())});
  const toggle=document.querySelector(".s-toggle"),nav=document.querySelector(".s-nav");
  if(toggle&&nav){
    const mobileMenu=window.matchMedia("(max-width: 960px)");
    const close=()=>{nav.classList.remove("is-open");toggle.setAttribute("aria-expanded","false");toggle.setAttribute("aria-label","Open symposium menu")};
    toggle.addEventListener("click",()=>{const open=toggle.getAttribute("aria-expanded")==="true";toggle.setAttribute("aria-expanded",String(!open));toggle.setAttribute("aria-label",open?"Open symposium menu":"Close symposium menu");nav.classList.toggle("is-open",!open)});
    nav.addEventListener("click",event=>{if(event.target.closest("a"))close()});
    document.addEventListener("keydown",event=>{if(event.key==="Escape"&&nav.classList.contains("is-open")){close();toggle.focus()}});
    document.addEventListener("click",event=>{if(nav.classList.contains("is-open")&&!nav.contains(event.target)&&!toggle.contains(event.target))close()});
    const resetAtDesktop=()=>{if(window.innerWidth>960)close()};
    // Listen to both signals: resize is the reliable fallback for browsers/webviews
    // that do not dispatch MediaQueryList change events consistently.
    window.addEventListener("resize",resetAtDesktop,{passive:true});
    if(mobileMenu.addEventListener)mobileMenu.addEventListener("change",resetAtDesktop);
    document.querySelectorAll(".s-nav a").forEach(link=>{const path=new URL(link.href,location.origin).pathname.replace(/\/$/,"");if(path===location.pathname.replace(/\/$/,""))link.setAttribute("aria-current","page")});
  }

  // Retrieve topical, openly licensed images sequentially from Wikimedia Commons.
  const apiCache=new Map();
  const visualImages={
    home:"10.jpg",
    programme:"9.jpg",
    papers:"2.jpg",
    dates:"12.jpg",
    tracks:"8.jpg",
    submission:"2.jpg",
    review:"3.jpg",
    presentation:"11.jpg",
    publication:"5.jpg",
    committee:"7.jpg",
    institutions:"1.jpg",
    contact:"12.jpg"
  };
  const clean=value=>String(value||"").replace(/<[^>]*>/g," ").replace(/&nbsp;/g," ").replace(/&amp;/g,"&").replace(/\s+/g," ").trim();
  async function searchCommons(query){
    if(apiCache.has(query))return apiCache.get(query);
    const params=new URLSearchParams({
      action:"query",generator:"search",gsrsearch:query,gsrnamespace:"6",gsrlimit:"10",
      prop:"imageinfo",iiprop:"url|extmetadata",iiurlwidth:"1600",iiextmetadatafilter:"Artist|LicenseShortName|LicenseUrl",format:"json",origin:"*",maxlag:"5"
    });
    const promise=(async()=>{
      const controller=new AbortController();
      const timeoutId=window.setTimeout(()=>controller.abort(),8000);
      let response;
      try{
        response=await fetch("https://commons.wikimedia.org/w/api.php?"+params.toString(),{
          headers:{Accept:"application/json","Api-User-Agent":"International-Mega-Symposium-2027/1.2 (https://aegis.siteracademynorge.no/; service@siteracademynorge.no)"},
          signal:controller.signal
        });
      }finally{window.clearTimeout(timeoutId)}
      if(!response.ok)throw new Error("Commons image search returned "+response.status);
      const data=await response.json(),pages=Object.values(data.query?.pages||{});
      const result=pages.map(page=>{
        const info=page.imageinfo?.[0],meta=info?.extmetadata||{};
        if(!info?.thumburl&&!info?.url)return null;
        const title=clean(page.title?.replace(/^File:/,""));
        return {url:info.thumburl||info.url,title,filePage:"https://commons.wikimedia.org/wiki/"+encodeURIComponent(page.title||"").replace(/%3A/gi,":").replace(/%20/g,"_"),artist:clean(meta.Artist?.value),license:clean(meta.LicenseShortName?.value),licenseUrl:meta.LicenseUrl?.value||""};
      }).find(Boolean);
      return result||null;
    })();
    apiCache.set(query,promise);
    try{return await promise}catch(error){apiCache.delete(query);throw error}
  }
  // Store attribution details for a dedicated licensing page rather than rendering source captions on images.
  function rememberImageLicence(info){
    if(!info?.filePage)return;
    const entry={
      page:location.pathname,
      pageTitle:document.title,
      imageTitle:info.title||"Image",
      artist:info.artist||"",
      license:info.license||"Licence details unavailable",
      licenseUrl:info.licenseUrl||info.filePage,
      filePage:info.filePage
    };
    try{
      const key="aegisImageCreditsV1";
      const current=JSON.parse(localStorage.getItem(key)||"[]");
      const withoutDuplicate=(Array.isArray(current)?current:[]).filter(item=>!(item.filePage===entry.filePage&&item.page===entry.page));
      withoutDuplicate.push(entry);
      localStorage.setItem(key,JSON.stringify(withoutDuplicate.slice(-100)));
    }catch(error){
      // Browser storage may be disabled; that must not prevent images from loading.
      console.warn("Image licensing details could not be cached in this browser.",error);
    }
  }
  function applyBackground(element,imageName){
    const selectedFile=/^\d{1,2}\.jpg$/i.test(imageName)
      ? imageName
      : (visualImages[pageVisual] || "10.jpg");
    const imageUrl="/27/"+selectedFile;
    if(element.classList.contains("s-page-hero")){
      element.style.setProperty("--page-cover-image",'url("'+imageUrl+'")');
      element.style.setProperty("--page-cover-position",selectedFile==="2.jpg"||selectedFile==="3.jpg"||selectedFile==="12.jpg"?"center 32%":"center 42%");
    }else if(element.classList.contains("s-hero-image")){
      element.style.backgroundImage='url("'+imageUrl+'")';
    }else{
      element.style.backgroundImage=element.classList.contains("s-final-cta")
        ? 'linear-gradient(90deg,rgba(6,24,39,.94),rgba(11,38,59,.82)),url("'+imageUrl+'")'
        : 'linear-gradient(90deg,rgba(6,24,39,.90),rgba(11,38,59,.78)),url("'+imageUrl+'")';
    }
    element.dataset.imageSource=imageUrl;
  }
  async function applyImage(img){
    const query=img.dataset.commonsQuery;if(!query)return;
    try{
      const info=await searchCommons(query);
      if(!info){img.classList.add("s-image-unavailable");return;}
      img.addEventListener("error",()=>{img.classList.add("s-image-unavailable");img.removeAttribute("src");},{once:true});
      img.dataset.imageSource=info.filePage;
      rememberImageLicence(info);
      img.src=info.url;
    }catch(error){console.warn("Topic image unavailable:",query,error)}
  }
  const pageVisual=document.body.dataset.visual,pageHero=document.querySelector(".s-page-hero");
  const symposiumFooter=document.querySelector(".s-footer");
  const symposiumFooterTop=symposiumFooter?.querySelector(".s-footer-top");
  const symposiumFooterGrid=symposiumFooter?.querySelector(".s-footer-grid");
  if(symposiumFooter&&symposiumFooterTop&&symposiumFooterGrid){
    symposiumFooterGrid.innerHTML="";
    const groups=[
      {title:"Explore the symposium",links:[["Overview","/first-symposium-2027/"],["Two-day programme","/first-symposium-2027/programme/"],["Important dates","/first-symposium-2027/important-dates/"],["Themes & tracks","/first-symposium-2027/tracks/"]]},
      {title:"Participate",links:[["Call for papers","/first-symposium-2027/call-for-papers/"],["Paper submission","/first-symposium-2027/submission/"],["Peer review","/first-symposium-2027/review/"],["Presentation","/first-symposium-2027/presentation/"],["Publication policy","/first-symposium-2027/publication/"]]},
      {title:"People & information",links:[["Organising committee","/first-symposium-2027/committee/"],["Institutional outreach","/first-symposium-2027/institutions/"],["Contact the organisers","/first-symposium-2027/contact/"],["AEGIS Journal","/"]]}
    ];
    for(const group of groups){
      const section=document.createElement("section");
      section.className="s-footer-group";
      const heading=document.createElement("h2");
      heading.textContent=group.title;
      section.append(heading);
      for(const [label,href] of group.links){
        const link=document.createElement("a");
        link.href=href;
        link.textContent=label;
        section.append(link);
      }
      symposiumFooterGrid.append(section);
    }
    let legalNav=symposiumFooter.querySelector(".s-footer-legal");
    if(!legalNav){
      legalNav=document.createElement("nav");
      legalNav.className="s-footer-legal";
      legalNav.setAttribute("aria-label","Journal policies and legal information");
      symposiumFooterGrid.insertAdjacentElement("afterend",legalNav);
    }
    legalNav.innerHTML="";
    for(const [label,href] of [["Privacy","/privacy/"],["Terms","/terms/"],["Accessibility","/accessibility/"],["Publication ethics","/publication-ethics/"],["Open access","/open-access/"],["Image credits","/image-credits/"]]){
      const link=document.createElement("a");
      link.href=href;
      link.textContent=label;
      legalNav.append(link);
    }
  }
  if(pageHero&&visualImages[pageVisual])pageHero.dataset.commonsBackground=visualImages[pageVisual];
  (async()=>{
    for(const element of document.querySelectorAll("[data-commons-background]"))await applyBackground(element,element.dataset.commonsBackground);
    for(const img of document.querySelectorAll("img[data-commons-query]"))await applyImage(img);
  })();
});