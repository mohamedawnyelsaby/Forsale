// The first thing that runs: language and theme, before the page paints.
// Extracted from index.html for issue 6 (a script-src without unsafe-inline cannot allow an inline script).
(function(){try{var l=localStorage.getItem("fs-lang")||((navigator.language||"").toLowerCase().indexOf("ar")===0?"ar":"en"),t=localStorage.getItem("fs-theme2")||"light",d=document.documentElement;d.lang=l;d.dir=l==="ar"?"rtl":"ltr";d.dataset.theme=t}catch(e){}})()
