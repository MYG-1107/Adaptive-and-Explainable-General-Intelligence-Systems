document.addEventListener("DOMContentLoaded",()=>{
  document.querySelectorAll("[data-year]").forEach(node=>{node.textContent=String(new Date().getFullYear())});
  const toggle=document.querySelector(".s-toggle"),nav=document.querySelector(".s-nav");
  if(toggle&&nav){
    const close=()=>{nav.classList.remove("is-open");toggle.setAttribute("aria-expanded","false");toggle.setAttribute("aria-label","Open symposium menu")};
    toggle.addEventListener("click",()=>{const open=toggle.getAttribute("aria-expanded")==="true";toggle.setAttribute("aria-expanded",String(!open));toggle.setAttribute("aria-label",open?"Open symposium menu":"Close symposium menu");nav.classList.toggle("is-open",!open)});
    nav.addEventListener("click",event=>{if(event.target.closest("a"))close()});
    document.addEventListener("keydown",event=>{if(event.key==="Escape"&&nav.classList.contains("is-open")){close();toggle.focus()}});
    document.addEventListener("click",event=>{if(nav.classList.contains("is-open")&&!nav.contains(event.target)&&!toggle.contains(event.target))close()});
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
      const response=await fetch("https://commons.wikimedia.org/w/api.php?"+params.toString(),{headers:{Accept:"application/json","Api-User-Agent":"IS-AEGIS-Symposium/1.1 (https://aegis.siteracademynorge.no/; siteracademynorge@gmail.com)"}});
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
  function creditNode(info){
    const line=document.createElement("p");line.className="s-image-credit";line.append("Image: ");
    const file=document.createElement("a");file.href=info.filePage;file.target="_blank";file.rel="noopener noreferrer";file.textContent=info.title||"Wikimedia Commons file";line.append(file);
    if(info.artist)line.append(" · "+info.artist);
    if(info.license){line.append(" · ");const licence=document.createElement("a");licence.href=info.licenseUrl||info.filePage;licence.target="_blank";licence.rel="noopener noreferrer";licence.textContent=info.license;line.append(licence)}
    return line;
  }
  function addBackgroundCredit(element,info){
    const line=document.createElement("p");line.className="s-background-credit";line.append("Image: ");
    const link=document.createElement("a");link.href=info.filePage;link.target="_blank";link.rel="noopener noreferrer";link.textContent=info.title||"Wikimedia Commons";line.append(link);
    if(info.artist)line.append(" · "+info.artist);
    if(info.license)line.append(" · "+info.license);
    (element.classList.contains("s-hero-image")?element.parentElement:element).append(line);
  }
  async function applyBackground(element,query){
    try{const info=await searchCommons(query);if(!info)return;const safeUrl=info.url.replace(/"/g,"%22");
      element.style.backgroundImage=element.classList.contains("s-final-cta")
        ? 'linear-gradient(90deg,rgba(6,24,39,.96),rgba(11,38,59,.86)),url("'+safeUrl+'")'
        : 'url("'+safeUrl+'")';
      addBackgroundCredit(element,info)}
    catch(error){console.warn("Topic image unavailable:",query,error)}
  }
  async function applyImage(img){
    const query=img.dataset.commonsQuery;if(!query)return;
    try{const info=await searchCommons(query);if(!info){img.classList.add("s-image-unavailable");img.setAttribute("aria-hidden","true");return;}img.src=info.url;img.dataset.imageSource=info.filePage;
      img.addEventListener("error",()=>{img.classList.add("s-image-unavailable");img.removeAttribute("src");},{once:true});
      const credit=creditNode(info),container=img.closest("figure,.s-keynote-card,.s-theme-card,.s-panel-art");if(container)container.append(credit)
    }catch(error){console.warn("Topic image unavailable:",query,error)}
  }
  const pageVisual=document.body.dataset.visual,pageHero=document.querySelector(".s-page-hero");
  if(pageHero&&visualQueries[pageVisual])pageHero.dataset.commonsBackground=visualQueries[pageVisual];
  (async()=>{
    for(const element of document.querySelectorAll("[data-commons-background]"))await applyBackground(element,element.dataset.commonsBackground);
    for(const img of document.querySelectorAll("img[data-commons-query]"))await applyImage(img);
  })();
});