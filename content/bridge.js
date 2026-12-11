(()=>{var c={dedupe:"data-gv-dedupe",noAnim:"data-gv-noanim",noPush:"data-gv-nopush",noBanner:"data-gv-nobanner",noToast:"data-gv-notoast",keys:"data-gv-keys",closeSel:"data-gv-closesel",leader:"data-gv-leader",comfort:"data-gv-comfort",comfortSize:"data-gv-comfort-size",comfortFont:"data-gv-comfort-font",plain:"data-gv-plain",noGrid:"data-gv-nogrid",lite:"data-gv-lite",roundDial:"data-gv-rounddial",mute:"data-gavriel-mute",mutedSounds:"data-gavriel-muted-sounds",soundVolumes:"data-gavriel-sound-volumes",alt:"data-gv-alt",altOnly:"data-gv-altonly",lead:"data-gv-lead",hint:"data-gv-hint",text:"data-gv-text",focus:"data-gv-focus",round:"data-gv-round",hideStrip:"data-gv-hide-strip",hideRail:"data-gv-hide-rail",autoRound:"data-gv-autoround",index:"data-gv-index",media:"data-gv-media",net:"data-gv-net",perf:"data-gv-perf",perfOn:"data-gv-perfon",warm:"data-gv-warm",errors:"data-gv-errors",socketDown:"data-gv-socket-down",alarmNew:"data-gv-alarm-new"},Ze=new Set(Object.values(c));var A={muteEnabled:!0,shortcutsEnabled:!0,openContactsTab:!0,revealSecrets:!0,showCallCard:!0,hideSoundBanner:!0,hideToasts:!0,plainEvents:!0,hideGridView:!0,liteMode:!0,cacheAssets:!0,localFonts:!0,blockPush:!0,dedupeAccount:!0,disableAnimations:!0,notifyEnabled:!0,mediaPlayer:!0,callRound:!0,accountIndex:!0,mascot:!0,autoRound:!0,comfortUi:!0,accountHighlight:!0,closeSelected:!0,closeWheel:!0,observationTip:!0,interventionNotes:!0,whatsappPicker:!0,leaderKey:!0,alarmOnlyNew:!1},R=Object.keys(A),k=["alarm","siren","beep"],g={...A,notifyTypes:["BUR","POW","PAN","MED","INC"],autoRoundMode:"off",autoRoundSeconds:50,comfortSize:"l",comfortFont:"atkinson",mutedSounds:[...k],knownSounds:[...k],soundVolumes:{}},B=c.mute,O=c.mutedSounds,L=c.soundVolumes,I="gavriel:sound-seen",nt="gavriel:tap",ot="gavriel:tap-replay",rt="gavriel:api-request",st="gavriel:api-result",it="gavriel:action-request",at="gavriel:action-result",ct="gavriel:sip-request",ut="gavriel:sip-result",lt="gavriel:rdial-request",dt="gavriel:rdial-result",U=/^[\w.-]{1,40}$/,ft={alarm:"Alarma",siren:"Sirena",beep:"Beep de eventos nuevos"};var f=(e)=>typeof e==="object"&&e!==null&&!Array.isArray(e),mt=(e)=>f(e)?e:null,gt=(e=200)=>(t)=>typeof t==="string"&&t.length<=e?t:void 0,Ut=(e)=>typeof e==="number"&&Number.isFinite(e)?e:void 0,yt=(e,t)=>(n)=>Number.isInteger(n)&&n>=e&&n<=t?n:void 0,St=(e)=>(t)=>typeof t==="string"&&e.includes(t)?t:void 0,Ft=(e)=>({optional:e});function At(e){let t=Object.entries(e);return(n)=>{if(!f(n))return;let o={};for(let[r,s]of t){let a=n[r];if(typeof s==="function"){let i=s(a);if(i===void 0)return;o[r]=i}else if(a!==void 0){let i=s.optional(a);if(i===void 0)return;o[r]=i}}return o}}var Et=(e,t=200)=>(n)=>typeof n==="string"&&n.length<=t&&e.test(n)?n:void 0;var be=50000,K=[35,45,50,60,90,120],he=25000,H=0.004,xe=30000,we=0.015,P=1000,Te=2500,Ce=[350,400,425,440,450,480],G=0.6,De=[913,1370,1776];function z(e,t,n){let o=e.length;if(o===0||n<=0)return 0;let r=2*Math.PI*t/n,s=2*Math.cos(r),a=0,i=0;for(let m=0;m<o;m++){let F=(e[m]??0)+s*a-i;i=a,a=F}let u=a*a+i*i-s*a*i;return 2*Math.sqrt(Math.max(0,u))/o}var Me=(e)=>{let t=0;for(let n=0;n<e.length;n++)t+=(e[n]??0)**2;return e.length?Math.sqrt(t/e.length):0};function xt(e,t){let n=Me(e);if(n<H)return{rms:n,tone:0,sit:0,voice:!1};let o=n*Math.SQRT2,r=0,s=0;for(let i of Ce){let u=z(e,i,t)/o;if(u>s)s=u,r=i}if(s<G)r=0;let a=0;return De.forEach((i,u)=>{if(z(e,i,t)/o>=G)a=u+1}),{rms:n,tone:r,sit:a,voice:n>=we&&r===0&&a===0}}var wt=()=>({toneOn:!1,toneSince:0,toneHz:0,offSince:0,cycles:[],ringSeen:!1,sitStep:0,sitAt:0,sitDone:!1,burstStart:null,burstMs:0,maxBurstMs:0,voicedMs:0,lastVoice:null,lastT:null,humanSeen:!1,firstT:0,energyMs:0}),Ne=(e)=>e.on>=150&&e.on<=550&&e.off>=100&&e.off<=650,V=(e)=>e>=600&&e<=1600;function Tt(e,t,n){let o={...e,cycles:e.cycles},r=e.lastT==null?0:Math.max(0,n-e.lastT);if(o.lastT=n,e.firstT===0)o.firstT=n;if(t.rms>=H)o.energyMs=e.energyMs+r;let s=t.tone>0;if(s&&!e.toneOn)o.toneOn=!0,o.toneSince=n,o.toneHz=t.tone;else if(!s&&e.toneOn){o.toneOn=!1,o.offSince=n;let i=n-e.toneSince;if(V(i))o.ringSeen=!0;o.cycles=[...e.cycles,{on:i,off:0}].slice(-6)}else if(s&&e.toneOn&&V(n-e.toneSince))o.ringSeen=!0;if(s&&!e.toneOn&&e.cycles.length>0){let i=e.cycles[e.cycles.length-1];if(i.off===0){let u=e.cycles.slice();u[u.length-1]={on:i.on,off:n-e.offSince},o.cycles=u}}if(t.sit>0&&!e.sitDone){let i=e.sitStep+1;if(t.sit===i&&n-e.sitAt<1500){if(o.sitStep=i,o.sitAt=n,i===3)o.sitDone=!0}else if(t.sit===1)o.sitStep=1,o.sitAt=n}if(t.voice){if(e.burstStart==null||e.lastVoice!=null&&n-e.lastVoice>P)o.burstStart=n,o.humanSeen=e.humanSeen;o.lastVoice=n,o.voicedMs=e.voicedMs+r}let a=o.lastVoice;return o.burstMs=o.burstStart!=null&&a!=null&&n-a<=P?a-o.burstStart:0,o.maxBurstMs=Math.max(e.maxBurstMs,o.burstMs),o}function Ct(e,t,n=!1){if(n)return"human";if(e.sitDone)return"sit";let o=e.cycles.filter((s)=>s.off>0).slice(-3);if(o.length>=3&&o.every(Ne))return"busy";if(e.firstT>0&&e.energyMs===0&&t-e.firstT>=he)return"dead";if(e.ringSeen&&(e.toneOn||e.offSince===0||t-e.offSince<5500)&&e.maxBurstMs<Te&&e.voicedMs===0)return"ringing";return e.ringSeen?"ringing":"unknown"}function Dt(e){let t=String(e).replace(/^\[[^\]]*\]\s*/,"").trim(),n=/:\s*(.*)$/.exec(t)?.[1]?.trim()??"";if(/^Llamando\b/i.test(t))return{kind:"dial",cause:""};if(/^Llamada confirmada/i.test(t))return{kind:"confirmed",cause:""};if(/^Llamada fallida/i.test(t))return{kind:"failed",cause:n};if(/^Llamada terminada/i.test(t))return{kind:"ended",cause:n};if(/^Llamada cortada por usuario/i.test(t))return{kind:"cut",cause:""};return{kind:"other",cause:""}}var b=86400000;function Mt(e,t){let n=/^\[(\d{1,2}):(\d{2}):(\d{2})\]/.exec(e);if(!n)return!1;let o=((Number(n[1])*60+Number(n[2]))*60+Number(n[3]))*1000,s=(((t.getHours()*60+t.getMinutes())*60+t.getSeconds())*1000-o+b)%b;return s>3000&&s<b-60000}var ve=[[/busy/i,"Ocupado"],[/no answer|expires|request timeout|rtp timeout/i,"No contesta"],[/rejected|redirected/i,"Rechazada"],[/unavailable|not found|address incomplete/i,"Número inexistente"]],_e=(e)=>ve.find(([t])=>t.test(e))?.[1]??"La llamada falló",ke={action:"wait",reason:""};function Nt(e){let t=(s)=>e.lines.find((a)=>a.kind===s);if(e.operatorSpoke)return{action:"stay",reason:"Hablaste vos"};if(t("cut"))return{action:"next",reason:"Cortaste la llamada"};let n=t("failed");if(n)return/cancel/i.test(n.cause)?{action:"none",reason:"Cancelada"}:{action:"next",reason:_e(n.cause)};if(t("ended")){if(!e.micMeasured&&e.talkedMs!=null&&e.talkedMs>=xe)return{action:"stay",reason:"La llamada terminó"};return{action:"next",reason:"Cortaron sin hablar"}}if(e.verdict==="busy")return{action:"hangup",reason:"Ocupado"};if(e.verdict==="sit")return{action:"hangup",reason:"Número inexistente"};if(e.verdict==="dead")return{action:"hangup",reason:"Sin timbrado"};let r=e.ringTimeoutMs??be;if(e.elapsedMs>=r)return{action:"hangup",reason:`Sonó ${Math.round(r/1000)} s sin respuesta`};return ke}var Re=["no-bridge","incoming","no-call","other-call","cancelled","watch-limit","disabled","replaced"],Be=(e)=>{throw Error(`Motivo inesperado: ${String(e)}`)};function vt(e){switch(e){case"no-bridge":return"No pude leer el softphone de Gavriel: ronda automática detenida (¿cambió la página?)";case"incoming":return"Entró una llamada: ronda automática detenida";case"no-call":return"No vi la llamada en el softphone: ronda automática detenida. Alt+Enter para seguir";case"other-call":return"Se marcó otra llamada: la ronda automática dejó de mirar. Alt+Enter para seguir";case"cancelled":return"La llamada se canceló: ronda automática detenida. Alt+Enter para seguir";case"watch-limit":return null;case"disabled":case"replaced":return null;default:return Be(e)}}function _t(e){if(e.reason==="Cortaste la llamada")return e.operatorSpoke?{grade:"error",why:"Siguió después de que hablaste vos"}:{grade:"ok",why:"Cortaste vos y siguió con el próximo"};let t=e.action==="hangup"||e.action==="next";if(t&&e.operatorSpoke)return{grade:"error",why:"Habría cortado una conversación"};if(e.stop&&e.stop!=="disabled"&&e.stop!=="replaced"&&e.stop!=="watch-limit")return{grade:"dudoso",why:`Dejó de mirar: ${e.stop}`};if(t){if(e.endedBy==="cut"&&e.decisionAtMs!=null&&e.elapsedMs-e.decisionAtMs>25000)return{grade:"dudoso",why:"Dejaste seguir la llamada mucho después de que decidiera cortar"};return{grade:"ok",why:"Habría cortado bien"}}if(e.action==="stay")return e.endedBy==="cut"&&!e.operatorSpoke&&e.elapsedMs<20000?{grade:"dudoso",why:"Dijo que atendió una persona y la cortaste enseguida"}:{grade:"ok",why:"Dejó la llamada en paz"};if(e.endedBy==="cut"&&!e.operatorSpoke&&e.elapsedMs>=20000)return{grade:"dudoso",why:"No decidió nada y la cortaste vos"};return{grade:"ok",why:"No tuvo nada que hacer"}}function kt(e,t){if(e.action==="stay")return`${e.reason}: la ronda espera`;if(e.action==="hangup"||e.action==="next")return t==="test"?`Modo prueba: ${e.reason} → cortaría y llamaría al siguiente`:`${e.reason} → siguiente`;return e.reason}var Rt="autoRoundLog",Oe=40,Le=600;function Bt(e){if(!Array.isArray(e))return[];let t=(o)=>typeof o==="number"&&Number.isFinite(o)?o:0,n=[];for(let o of e.slice(-Oe)){if(!f(o))continue;let r=o;n.push({at:typeof r.at==="string"?r.at.slice(0,8):"",mode:r.mode==="live"?"live":"test",action:["wait","hangup","next","stay","none"].find((s)=>s===r.action)??"none",reason:typeof r.reason==="string"?r.reason.slice(0,60):"",decisionAtMs:typeof r.decisionAtMs==="number"?r.decisionAtMs:null,endedBy:["cut","ended","failed","open"].find((s)=>s===r.endedBy)??"open",cause:typeof r.cause==="string"?r.cause.slice(0,40):"",elapsedMs:t(r.elapsedMs),talkedMs:typeof r.talkedMs==="number"?r.talkedMs:null,operatorSpoke:r.operatorSpoke===!0,verdict:["unknown","ringing","busy","sit","human","machine","dead"].find((s)=>s===r.verdict)??"unknown",maxBurstMs:t(r.maxBurstMs),voicedMs:t(r.voicedMs),energyMs:t(r.energyMs),toneHz:t(r.toneHz),cycles:t(r.cycles),sitSeen:r.sitSeen===!0,stop:Re.find((s)=>s===r.stop)??"",trace:typeof r.trace==="string"?r.trace.slice(0,Le):""})}return n}var Ie=["BUR","POW","PAN","MED","INC"],Lt={BUR:"Robo / intrusión",POW:"Falla de energía",PAN:"Pánico",MED:"Emergencia médica",INC:"Incendio"},It={BUR:"\uD83D\uDEA8",PAN:"\uD83C\uDD98",MED:"\uD83E\uDE7A",INC:"\uD83D\uDD25",POW:"⚡"};var Pe=[{type:"MED",test:(e)=>e>=100&&e<=109},{type:"INC",test:(e)=>e>=110&&e<=119},{type:"PAN",test:(e)=>e>=120&&e<=129},{type:"BUR",test:(e)=>e>=130&&e<=139},{type:"POW",test:(e)=>e===301||e===311}];function Ge(e){let t=/^E(\d{3})$/i.exec(e.trim());if(!t)return null;let n=Number(t[1]);return Pe.find((o)=>o.test(n))?.type??null}var W=500,l=(e)=>typeof e==="string"?e.trim():"",d=(e)=>typeof e==="object"&&e!==null;function Pt(e){let t=Array.isArray(e)?e:d(e)&&Array.isArray(e.data)?e.data:[],n=[];for(let o of t.slice(0,W)){if(!d(o)||!d(o.account))continue;let r=l(o.account.id);if(!r)continue;let s=[];if(d(o.events_by_code))for(let a of Object.values(o.events_by_code)){if(!d(a)||!d(a.code))continue;let i=l(a.code.code);if(!i)continue;let u=d(a.last_event)?a.last_event:{},m=d(u.zone)?[l(u.zone.code),l(u.zone.name)].filter(Boolean).join(" - "):l(u.zoneCode);s.push({code:i,name:l(a.code.name),count:typeof a.count==="number"?a.count:1,zone:m})}n.push({accountId:r,accountName:l(o.account.name),accountNumber:l(o.account.accountNumber),groups:s})}return n}function Gt(e){if(!Array.isArray(e))return[];let t=[];for(let n of e.slice(0,W)){if(!d(n)||!l(n.accountId)||!Array.isArray(n.groups))continue;let o=[];for(let r of n.groups){if(!d(r)||!l(r.code))continue;o.push({code:l(r.code),name:l(r.name),count:typeof r.count==="number"?r.count:1,zone:l(r.zone)})}t.push({accountId:l(n.accountId),accountName:l(n.accountName),accountNumber:l(n.accountNumber),groups:o})}return t}function zt(e,t){if(!e)return[];let n=new Map;for(let r of e)for(let s of r.groups)n.set(`${r.accountId}|${s.code}`,s.count);let o=[];for(let r of t)for(let s of r.groups){let a=Ge(s.code);if(!a)continue;let i=s.count-(n.get(`${r.accountId}|${s.code}`)??0);if(i<=0)continue;o.push({type:a,accountId:r.accountId,accountName:r.accountName,accountNumber:r.accountNumber,code:s.code,codeName:s.name,zone:s.zone,added:i})}return o}var ze=30000,Ve=5;function Vt(e,t){return e.filter((n)=>{let o=(t(n.accountNumber)??"").trim().toLowerCase();return o===""||o==="active"})}function Kt(e,t,n){let o=t.filter((a)=>n-a<ze),r=Math.max(0,Ve-o.length),s=e.slice(0,r);return{show:s,summarized:e.length-s.length,sent:[...o,...s.map(()=>n)]}}var j=(e)=>Ie.includes(e);var q=(e)=>Array.isArray(e)&&e.every((t)=>typeof t==="string"&&U.test(t));function Y(e){let t={};for(let n of R)t[n]=typeof e[n]==="boolean"?e[n]:A[n];return{...t,notifyTypes:Array.isArray(e.notifyTypes)?[...new Set(e.notifyTypes.filter(j))]:[...g.notifyTypes],autoRoundMode:e.autoRoundMode==="live"?"live":e.autoRoundMode==="test"?"test":"off",comfortFont:e.comfortFont==="plex"||e.comfortFont==="inter"||e.comfortFont==="segoe"?e.comfortFont:"atkinson",comfortSize:e.comfortSize==="m"||e.comfortSize==="xl"?e.comfortSize:"l",autoRoundSeconds:K.includes(e.autoRoundSeconds)?e.autoRoundSeconds:50,mutedSounds:q(e.mutedSounds)?e.mutedSounds:[...g.mutedSounds],knownSounds:q(e.knownSounds)?e.knownSounds:[...g.knownSounds],soundVolumes:Ke(e.soundVolumes)}}function Ke(e){let t={};if(!f(e))return t;for(let[n,o]of Object.entries(e).slice(0,50))if(U.test(n)&&typeof o==="number"&&Number.isFinite(o))t[n.toLowerCase()]=Math.round(Math.min(100,Math.max(0,o)));return t}var h=null,x=!1;function w(){if(!x){x=!0;try{chrome.storage.onChanged.addListener((e,t)=>{if(t==="local")h=null})}catch{x=!1}}return h??=(async()=>{try{return Y(await chrome.storage.local.get(g))}catch{return Y({})}})(),h}async function X(e){return(await w())[e]}async function J(e){try{await chrome.storage.local.set(e)}catch{}}function Q(e,t,...n){return t==="local"&&n.some((o)=>(o in e))}var Z="gv-font",Xt=(e)=>typeof e==="string"&&/^[\w-]+(?:\.[\w-]+)*\.woff2$/.test(e)&&e.length<=80;function Jt(e){let t="";for(let n=0;n<e.length;n+=32768)t+=String.fromCharCode(...e.subarray(n,n+32768));return btoa(t)}function ee(e){let t=atob(e),n=new Uint8Array(new ArrayBuffer(t.length));for(let o=0;o<t.length;o++)n[o]=t.charCodeAt(o);return n.buffer}var te=`/* Geist y Geist Mono (SIL Open Font License 1.1) servidas desde la extensión en lugar de fonts.googleapis.com */
@font-face {
  font-family: 'Geist';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(geist-latin-ext.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
@font-face {
  font-family: 'Geist';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(geist-latin.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: 'Geist';
  font-style: normal;
  font-weight: 500;
  font-display: swap;
  src: url(geist-latin-ext.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
@font-face {
  font-family: 'Geist';
  font-style: normal;
  font-weight: 500;
  font-display: swap;
  src: url(geist-latin.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: 'Geist';
  font-style: normal;
  font-weight: 600;
  font-display: swap;
  src: url(geist-latin-ext.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
@font-face {
  font-family: 'Geist';
  font-style: normal;
  font-weight: 600;
  font-display: swap;
  src: url(geist-latin.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: 'Geist';
  font-style: normal;
  font-weight: 700;
  font-display: swap;
  src: url(geist-latin-ext.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
@font-face {
  font-family: 'Geist';
  font-style: normal;
  font-weight: 700;
  font-display: swap;
  src: url(geist-latin.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: 'Geist';
  font-style: normal;
  font-weight: 800;
  font-display: swap;
  src: url(geist-latin-ext.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
@font-face {
  font-family: 'Geist';
  font-style: normal;
  font-weight: 800;
  font-display: swap;
  src: url(geist-latin.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: 'Geist Mono';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(geist-mono-latin-ext.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
@font-face {
  font-family: 'Geist Mono';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(geist-mono-latin.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: 'Geist Mono';
  font-style: normal;
  font-weight: 500;
  font-display: swap;
  src: url(geist-mono-latin-ext.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
@font-face {
  font-family: 'Geist Mono';
  font-style: normal;
  font-weight: 500;
  font-display: swap;
  src: url(geist-mono-latin.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: 'Geist Mono';
  font-style: normal;
  font-weight: 700;
  font-display: swap;
  src: url(geist-mono-latin-ext.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
@font-face {
  font-family: 'Geist Mono';
  font-style: normal;
  font-weight: 700;
  font-display: swap;
  src: url(geist-mono-latin.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
`;var ne=`/* Atkinson Hyperlegible Next (SIL Open Font License 1.1, ver Atkinson-LICENSE.txt): fuente variable, solo el alfabeto latino (cubre el español: tildes, ñ, ü); los pesos 400 a 600 van en un archivo. Los caracteres de otras lenguas caen a la tipografía de respaldo. */
@font-face {
  font-family: 'Atkinson Hyperlegible Next';
  font-style: normal;
  font-weight: 400 600;
  font-display: swap;
  src: url(atkinson-latin.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
`;var oe=`/* Inter (SIL Open Font License 1.1, ver Inter-LICENSE.txt): fuente variable, solo el alfabeto latino (cubre el español: tildes, ñ, ü); los pesos 400 a 600 van en un archivo. Los caracteres de otras lenguas caen a la tipografía de respaldo. */
@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 400 600;
  font-display: swap;
  src: url(inter-latin.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
`;var re=`/* IBM Plex Sans (SIL Open Font License 1.1, ver IBM-Plex-LICENSE.txt): fuente variable, solo el alfabeto latino (cubre el español: tildes, ñ, ü); todos los pesos van en un archivo. Los caracteres de otras lenguas caen a la tipografía de respaldo. */
@font-face {
  font-family: 'IBM Plex Sans';
  font-style: normal;
  font-weight: 100 700;
  font-display: swap;
  src: url(plex-sans-latin.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
`;var se="gv-fonts",ie="gv-comfort-font",qe={atkinson:ne,inter:oe,plex:re},ce=/^https:\/\/fonts\.googleapis\.com\/css2\?family=Geist/,y;function Ye(e){let t=[];for(let n of e.matchAll(/@font-face\s*\{([^}]*)\}/g)){let o=n[1],r=(Ee)=>new RegExp(`(?:^|;)\\s*${Ee}\\s*:\\s*([^;]+)`).exec(o)?.[1]?.trim(),s=r("font-family")?.replace(/^['"]|['"]$/g,""),a=/url\(\s*['"]?([\w.-]+\.woff2)/.exec(o)?.[1];if(!s||!a)continue;let i={},u=r("font-weight"),m=r("font-style"),F=r("unicode-range"),_=r("font-display");if(u)i.weight=u;if(m)i.style=m;if(F)i.unicodeRange=F;if(_)i.display=_;t.push({family:s,file:a,descriptors:i})}return t}var ae=new Map,Xe=(e)=>{let t=ae.get(e);if(!t)t=chrome.runtime.sendMessage({type:Z,file:e}).then((n)=>typeof n==="string"&&n.length>0?ee(n):null).catch(()=>null),ae.set(e,t);return t},S=new Map;async function ue(e,t){if(S.has(e))return;let n=[];S.set(e,n);for(let o of Ye(t)){let r=await Xe(o.file);if(!r||S.get(e)!==n)return;let s=new FontFace(o.family,r,o.descriptors);n.push(s),document.fonts.add(s)}}function le(e){for(let t of S.get(e)??[])document.fonts.delete(t);S.delete(e)}function T(e){for(let t of e.querySelectorAll('link[rel="stylesheet"]'))if(ce.test(t.href))t.remove()}function Je(e){if(y?.disconnect(),y=void 0,!e)return;T(document),y=new MutationObserver((t)=>{for(let n of t)for(let o of n.addedNodes)if(o instanceof HTMLLinkElement){if(ce.test(o.href))o.remove()}else if(o instanceof Element)T(o)}),y.observe(document.documentElement,{childList:!0,subtree:!0}),document.addEventListener("DOMContentLoaded",()=>{if(!y)return;T(document),y.disconnect(),y=void 0},{once:!0})}function de(e){if(Je(e),!e)return le(se);ue(se,te)}var C=null;function fe(e,t="atkinson"){if(e&&C===t)return;le(ie),C=null;let n=e?qe[t]:void 0;if(!n)return;C=t,ue(ie,n)}var E="soundFileIndex",D=(e)=>`soundFile:${e}`,M=1500000,pe="gavriel:sound-replace",me="gavriel:sound-replace-request",ge=/^audio\/[\w.+-]{1,40}$/,Qe=/\.(mp3|wav|ogg|oga|m4a|aac|webm|flac)$/i;function fn(e){if(!ge.test(e.type)&&!Qe.test(e.name))return"Ese archivo no es de audio (mp3, wav, ogg, m4a…).";if(e.size<=0)return"El archivo está vacío.";if(e.size>M)return`Es muy grande (${(e.size/1e6).toFixed(1)} MB): el máximo es 1,5 MB.`;return null}function N(e){return typeof e==="string"&&e.length<M*1.4+100&&/^data:audio\/[\w.+-]{1,40};base64,[A-Za-z0-9+/]+={0,2}$/.test(e)}function Ue(e){let t={};if(!f(e))return t;for(let[n,o]of Object.entries(e).slice(0,50)){if(!U.test(n)||!o||typeof o!=="object")continue;let r=o;t[n.toLowerCase()]={fileName:typeof r.fileName==="string"?r.fileName.slice(0,120):"audio",size:typeof r.size==="number"&&Number.isFinite(r.size)?r.size:0,type:typeof r.type==="string"&&ge.test(r.type)?r.type:"audio/mpeg"}}return t}function pn(e){let t=new Map;if(typeof e!=="string"||e.length>M*1.4*20)return t;try{let n=JSON.parse(e);if(!f(n))return t;for(let[o,r]of Object.entries(n))if(U.test(o)&&N(r))t.set(o.toLowerCase(),r)}catch{}return t}function mn(e){let t=e.indexOf(","),n=/^data:([^;]+);/.exec(e)?.[1]??"audio/mpeg",o=atob(e.slice(t+1)),r=new Uint8Array(o.length);for(let s=0;s<o.length;s++)r[s]=o.charCodeAt(s);return new Blob([r],{type:n})}var p=document.documentElement;function ye(e){de(e.localFonts);let t=[[c.dedupe,e.dedupeAccount],[c.noAnim,e.disableAnimations],[c.noPush,e.blockPush],[c.noBanner,e.hideSoundBanner],[c.noToast,e.hideToasts],[c.keys,e.accountHighlight],[c.closeSel,e.closeSelected||e.closeWheel||e.observationTip],[c.alarmNew,e.alarmOnlyNew],[c.comfort,e.comfortUi],[c.plain,e.plainEvents],[c.noGrid,e.hideGridView],[c.lite,e.liteMode]];for(let[n,o]of t)p.toggleAttribute(n,o);if(e.comfortUi)p.setAttribute(c.comfortSize,e.comfortSize);else p.removeAttribute(c.comfortSize);if(e.comfortUi)p.setAttribute(c.comfortFont,e.comfortFont);else p.removeAttribute(c.comfortFont);fe(e.comfortUi,e.comfortFont)}function Se(e){p.setAttribute(L,JSON.stringify(e.soundVolumes)),p.setAttribute(B,e.muteEnabled?"1":"0"),p.setAttribute(O,JSON.stringify(e.mutedSounds))}async function Fe(){try{let{netStatus:e}=await chrome.storage.local.get("netStatus");if(e)p.setAttribute(c.net,JSON.stringify(e))}catch{}}async function Ae(){Fe();let e=await w();Se(e),ye(e)}ye(g);Se(g);Ae();chrome.storage.onChanged.addListener((e,t)=>{if(t==="local"&&"netStatus"in e)Fe();if(Q(e,t,"muteEnabled","mutedSounds","soundVolumes","hideSoundBanner","hideToasts","comfortUi","comfortSize","comfortFont","plainEvents","hideGridView","liteMode","localFonts","dedupeAccount","disableAnimations","blockPush","accountHighlight","closeSelected","closeWheel","observationTip","alarmOnlyNew"))Ae()});async function v(){try{let e=Ue((await chrome.storage.local.get(E))[E]),t=Object.keys(e).map(D),n=t.length>0?await chrome.storage.local.get(t):{},o={};for(let r of Object.keys(e)){let s=n[D(r)];if(N(s))o[r]=s}document.dispatchEvent(new CustomEvent(pe,{detail:JSON.stringify(o)}))}catch{}}v();document.addEventListener(me,()=>void v());chrome.storage.onChanged.addListener((e,t)=>{if(t==="local"&&E in e)v()});document.addEventListener(I,(e)=>{let t=e.detail,n=typeof t==="string"?t.toLowerCase():"";if(!U.test(n))return;X("knownSounds").then((o)=>{if(!o.includes(n))J({knownSounds:[...o,n].slice(0,50)})})});})();
