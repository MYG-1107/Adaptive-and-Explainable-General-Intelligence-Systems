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
  const visualQueries={
    home:"artificial intelligence technology computing",
    programme:"academic conference audience technology",
    papers:"scientific research academic paper",
    dates:"academic conference calendar workspace",
    tracks:"artificial intelligence research technology",
    submission:"research writing laptop manuscript",
    review:"scientific peer review research documents",
    presentation:"online academic presentation conference",
    publication:"scientific journal publication research",
    committee:"academic committee team meeting",
    institutions:"university campus higher education",
    contact:"global research network communication"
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
  async function applyBackground(element,query){
    try{const info=await searchCommons(query);if(!info)return;const safeUrl=info.url.replace(/"/g,"%22");
      element.style.backgroundImage=element.classList.contains("s-final-cta")
        ? 'linear-gradient(90deg,rgba(6,24,39,.96),rgba(11,38,59,.86)),url("'+safeUrl+'")'
        : 'url("'+safeUrl+'")';
      element.dataset.imageSource=info.filePage;rememberImageLicence(info)}
    catch(error){console.warn("Topic image unavailable:",query,error)}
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
  if(symposiumFooter&&symposiumFooterTop){
    let legalNav=symposiumFooter.querySelector(".s-footer-legal");
    if(!legalNav){
      legalNav=document.createElement("nav");
      legalNav.className="s-footer-legal";
      legalNav.setAttribute("aria-label","Essential legal and contact information");
      symposiumFooterTop.insertAdjacentElement("afterend",legalNav);
    }
    const essentialPages=[
      ["Privacy","/privacy/"],
      ["Terms","/terms/"],
      ["Accessibility","/accessibility/"],
      ["Publication ethics","/publication-ethics/"],
      ["Open access","/open-access/"],
      ["Image licensing","/image-credits/"],
      ["Contact","/first-symposium-2027/contact/"],
      ["AEGIS Journal","/"]
    ];
    for(const [label,href] of essentialPages){
      if(legalNav.querySelector('a[href="' + href + '"]'))continue;
      const link=document.createElement("a");
      link.href=href;
      link.textContent=label;
      legalNav.append(link);
    }
  }
  if(pageHero&&visualQueries[pageVisual])pageHero.dataset.commonsBackground=visualQueries[pageVisual];
  (async()=>{
    for(const element of document.querySelectorAll("[data-commons-background]"))await applyBackground(element,element.dataset.commonsBackground);
    for(const img of document.querySelectorAll("img[data-commons-query]"))await applyImage(img);
  })();
});