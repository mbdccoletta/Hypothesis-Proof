/* Gerado por tools/port.py a partir de proof-chain/app-template.html. Não editar à mão. */
// @ts-nocheck
/* eslint-disable */
const LAYOUT='<div class="layout" id="layout"><main class="content"><div class="page" id="page"></div></main><aside class="details" id="details"><div class="details__in" id="dbody"></div></aside></div>';
export function mountProofChain(host, RUNS, api){
host.innerHTML=LAYOUT;
let RO=null;


/* ================================================================
   Regra do app: toda a inteligência vem do SRE Agent.
   O app só organiza o que o agente devolveu e o que a plataforma
   mediu ao re-executar a DQL do agente. Os números deste arquivo
   saem de regras fixas declaradas abaixo (VERDICT), nada mais.
   ================================================================ */
const qs=new URLSearchParams(api.params||"");
/* one time zone for the whole app: the user's Dynatrace preference */
const TZ=api.tz||undefined;
const hmz=x=>{const d=new Date(x);return isNaN(d)?'':d.toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZone:TZ})};
const dt=x=>{const d=new Date(x);return isNaN(d)?'':d.toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:TZ})};
let TREE_LAYOUT=(()=>{try{return localStorage.getItem('pc-layout')||'lanes'}catch(e){return 'lanes'}})();
/* display-time English for verifier texts stored by earlier runs */
const EN=[[/janela sem pontos \(antes (\d+), depois (\d+)\)/g,'window without points (before $1, after $2)'],[/ depois ([\d.,]+) \/ antes /g,' after $1 / before '],[/\blinha\(s\)/g,'record(s)'],[/ na janela da afirmação/g,' in the claim window'],[/nenhum ponto dentro da janela da afirmação/g,'no point inside the claim window'],[/campo "([^"]+)" não veio no resultado/g,'field "$1" is not in the result'],[/critério ausente/g,'no criterion'],[/agente: (\w+) · critério: (\w+)/g,'agent: $1 · criterion: $2'],[/mesma consulta 24 h antes: /g,'same query 24 h earlier: '],[/consulta sem from:\/to: absolutos/g,'query without absolute from:/to:'],[/aspas simples trocadas por duplas pela plataforma/g,'single quotes replaced with double quotes by the platform'],[/kind desconhecido: /g,'unknown kind: ']];
const en=t=>EN.reduce((x,[r,v])=>x.replace(r,v),String(t??''));
RUNS.forEach(R=>(R.claims||[]).forEach(c=>{const e=c.verification?.criterion_eval;if(e?.detail)e.detail=en(e.detail);(c.checks||[]).forEach(k=>{if(k.detail)k.detail=en(k.detail)});if(c.verification?.normalized)c.verification.normalized=en(c.verification.normalized)}));
const esc=s=>String(s??'').replace(/[&<>"]/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[m]);
const A=RUNS.find(r=>(r.execution_id||'').startsWith(qs.get('e')||'~'))||RUNS.find(r=>r.problem===qs.get('p'))||RUNS[0];
const C=Object.fromEntries(A.claims.map(c=>[c.id,c]));
const step=id=>(A.steps||[]).find(s=>(s.claim_ids||[]).includes(id));
/* ---------- VERDICT: único lugar com regras e palavras de status ---------- */
const HYP={confirmed:['Kept','good'],refuted:['Ruled out','neutral'],inconclusive:['Inconclusive','warn'],not_tested:['Not tested','neutral']};
const EV={PASS:['Met','good'],FAIL:['Not met','bad'],NOT_EVALUABLE:['Not evaluable','neutral']};
const ev=c=>c?.verification?.criterion_eval?.result||'NOT_EVALUABLE';
const rows=c=>c?.verification?.rows??0;
const fails=c=>(c.checks||[]).filter(k=>k.result==='FAIL');
const SOFT=new Set(['AGENT_VERDICT_MATCHES_CRITERION','SPECIFIC_TO_INCIDENT','DQL_WINDOW_CLOSED','DQL_ABSOLUTE_WINDOW']);
const RULE={DQL_WINDOW_COVERS_CLAIM:'Query window covers the claim',CAUSE_BEFORE_EFFECT:'Cause before effect',AGENT_VERDICT_MATCHES_CRITERION:'Agent verdict matches its own criterion',AI_OUTPUT_IN_EVIDENCE:'No AI output used as evidence',DQL_ABSOLUTE_WINDOW:'Query has an absolute window',DQL_WINDOW_CLOSED:'Window closed before verification',METRIC_EXISTS:'Metric exists in this environment',SPECIFIC_TO_INCIDENT:'Specific to the incident (24 h earlier control)'};
const A_whyNot=(R,id)=>R.selected_root_cause?.why_not?.[id]||'';
/* hypothesis or Davis signal → one of: load, dependency, resource, crash, config, other */
const catOf=t=>{t=String(t||'').toLowerCase();return /\b(load|traffic|throughput|surge|request volume)\b/.test(t)?'load':/(depend|database|\bdb\b|dynamo|downstream|upstream|external api|cache|\bsql\b)/.test(t)?'dependency':/(cpu|memory|resource|saturat|throttl|\boom|limit|disk)/.test(t)?'resource':/(crash|restart|loop|probe)/.test(t)?'crash':/(config|deploy|change|flag|rollout|image|code|regression|release|fail_rate|env var)/.test(t)?'config':'other'};
function critMisfit(c){if(!c)return null;
 if(['exists','absent'].includes(c.kind)&&c.aggregate&&c.aggregate!=='count')return{code:'CRITERION_KIND',detail:`"${c.kind}" only counts result rows, but the criterion names a value (${c.aggregate}(${c.field||''}) ${c.operator||''} ${c.value??''}); a threshold is needed`};
 if(c.kind==='ratio'){if(!c.before?.from||!c.after?.from)return{code:'RATIO_WINDOWS',detail:'ratio without both before and after windows'};const bt=Date.parse(c.before.to),af=Date.parse(c.after.from);if(!isNaN(bt)&&!isNaN(af)&&af<bt)return{code:'RATIO_WINDOWS',detail:'the before and after windows overlap'}}
 {const v=Number(c.value),op=c.operator;if((c.kind==='ratio'&&['>','>='].includes(op)&&v<=0)||(c.kind==='threshold'&&c.aggregate==='count'&&((op==='>='&&v<=0)||(op==='>'&&v<0))))return{code:'CANNOT_FAIL',detail:`${c.kind==='ratio'?'ratio':'count'} ${op} ${c.value} is always true, so the check cannot fail`}}
 return null}
function analyze(R){
R.claims.forEach(c=>{const e=c.verification?.criterion_eval;if(!e||e.code||e.result==='NOT_EVALUABLE')return;const m=critMisfit(c.criterion);if(m)c.verification.criterion_eval={result:'NOT_EVALUABLE',...m,stored:e.result,stored_detail:e.detail}});
const Cx=Object.fromEntries(R.claims.map(c=>[c.id,c]));const step=id=>(R.steps||[]).find(s=>(s.claim_ids||[]).includes(id));
const ctxH=(R.hypotheses||[]).find(h=>h.id==='H0'||/contexto|context/i.test(h.title||''));
const HY=(R.hypotheses||[]).filter(h=>h!==ctxH);
const SEL=R.selected_root_cause&&HY.find(h=>h.id===R.selected_root_cause.hypothesis)||null;
const SYM=new Set([...(R.symptom_claim_ids||[]),...R.claims.filter(c=>/^symptom$/i.test(c.hypothesis||'')).map(c=>c.id)]);
// the agent writes mechanism hypotheses as ids or as objects ({id|hypothesis|title,…}): keep the id, or the title when there is none
const MECH=new Set((R.mechanism_hypotheses||[]).map(x=>x&&typeof x==='object'?String(x.id??x.hypothesis??x.title??''):String(x)).filter(Boolean));
const kept=SEL?[SEL,...HY.filter(h=>MECH.has(h.id)&&h!==SEL)]:HY.filter(h=>h.status==='confirmed');
const chain=R.claims.filter(c=>kept.some(h=>h.id===c.hypothesis)&&c.verdict==='confirmed').sort((a,b)=>(step(a.id)?.n??99)-(step(b.id)?.n??99)||a.id.localeCompare(b.id,undefined,{numeric:true}));
/* a prova sustenta o que o agente disse? (regra única, usada em toda a tela) */
/* the claim names an entity, but the query returned other entities too: the criterion was applied to the wrong scope */
const IDRX=/\b[A-Z][A-Z0-9_]*-[0-9A-F]{16}\b/g;
const scopeOff=c=>{const named=new Set(`${c.title||''} ${c.statement||''} ${c.observed?.text||''}`.match(IDRX)||[]);if(!named.size||rows(c)<2)return null;
 const seen=new Set(c.verification?.entities||[]);(c.verification?.sample||[]).forEach(r=>Object.entries(r).forEach(([k,v])=>{if(k.startsWith('dt.entity.')&&typeof v==='string'&&/^[A-Z][A-Z0-9_]*-[0-9A-F]{16}$/.test(v))seen.add(v)}));
 const other=[...seen].filter(x=>!named.has(x));return other.length?{named:[...named],other}:null};
const SUP=c=>{const r=ev(c);if(c.verification?.state==='EMPTY'&&(c.checks||[]).some(k=>k.rule==='DQL_ABSOLUTE_WINDOW'&&k.result==='FAIL'))return['No window','neutral'];if(r==='NOT_EVALUABLE')return['Not evaluable','neutral'];if(c.verification?.unknown_metrics)return['Unknown metric','neutral'];if(c.verdict==='inconclusive')return['No conclusion','warn'];
 if(r==='FAIL'&&c.verdict==='confirmed'&&scopeOff(c))return['Wrong scope','neutral'];
 const ok=(c.verdict==='confirmed'&&r==='PASS')||(c.verdict==='refuted'&&r==='FAIL');return !ok?['Different on re-run','neutral']:fails(c).some(k=>!SOFT.has(k.rule))?['Outside platform rules','neutral']:['Supports','good']};
const proven=c=>SUP(c)[1]==='good';
const provenN=chain.filter(proven).length;
/* lacunas = regras fixas sobre os dados; nenhuma interpretação */
const GAPS=[];
if(SEL&&SEL.status!=='confirmed')GAPS.push({sev:'bad',word:'Choice',title:`"${SEL.title}" is the selected root cause and is marked ${HYP[SEL.status]?.[0].toLowerCase()||SEL.status} in the hypothesis list`,meta:SEL.title,ref:SEL.id,num:'✕',numl:'rule'});
if(!R.selected_root_cause)GAPS.push({sev:'bad',word:'Choice',title:'No root cause was selected in this run',meta:'the adjudication step returned no choice',ref:'VERD',num:'✕',numl:'decision'});
if(R.selected_root_cause&&!SEL)GAPS.push({sev:'bad',word:'Choice',title:`The selected hypothesis (${R.selected_root_cause.hypothesis}) is not among the listed hypotheses`,meta:'',ref:'VERD',num:'✕',numl:'rule'});
/* regra: um mecanismo não pode começar antes da causa escolhida (horários declarados pelo próprio agente) */
const tmin=(cs)=>{const v=cs.flatMap(c=>[c.cause_time,c.effect_onset]).filter(Boolean).map(x=>Date.parse(x)).filter(x=>!isNaN(x));return v.length?Math.min(...v):NaN};
if(SEL){const selCause=tmin(R.claims.filter(c=>c.hypothesis===SEL.id&&c.verdict==='confirmed'&&c.type!=='refutation'&&c.cause_time).map(c=>({cause_time:c.cause_time})));
 HY.filter(h=>MECH.has(h.id)).forEach(h=>{const m=tmin(R.claims.filter(c=>c.hypothesis===h.id&&c.verdict==='confirmed'));if(!isNaN(selCause)&&!isNaN(m)&&m<selCause){const f=x=>hmz(x);
  GAPS.push({sev:'warn',word:'Timing',title:`"${h.title}" is linked as the mechanism; its recorded times start before the selected cause`,meta:`mechanism from ${f(m)} · selected cause from ${f(selCause)}`,ref:h.id,num:'✕',numl:'order'})}})}
if(SEL&&SEL.explains_symptoms===false)GAPS.push({sev:'bad',word:'Choice',title:`"${SEL.title}" is the selected root cause; the SRE Agent noted it does not explain all symptoms`,meta:SEL.why||'',ref:SEL.id,num:'✕',numl:'rule'});
/* regra: a causa escolhida não pode começar depois dos sintomas (horários declarados pelo agente) */
if(SEL&&R.symptoms_onset){const so=Date.parse(R.symptoms_onset),sc=tmin(R.claims.filter(c=>c.hypothesis===SEL.id&&c.verdict==='confirmed'&&c.type!=='refutation'&&c.cause_time).map(c=>({cause_time:c.cause_time})));
 if(!isNaN(so)&&!isNaN(sc)&&sc>so){const f=x=>hmz(x),gap=Math.round((sc-so)/60000),near=gap<=5;GAPS.push({sev:near?'warn':'bad',word:'Timing',title:near?`The selected cause starts ${gap} min after the symptoms, within the data resolution`:`The selected cause starts ${gap} min after the symptoms`,meta:`cause from ${f(sc)} · symptoms from ${f(so)}`,ref:SEL.id,num:'✕',numl:'order'})}}
/* regra: uma hipótese descartada precisa de ao menos uma afirmação de descarte sustentada pela plataforma */
HY.filter(h=>h.status==='refuted').forEach(h=>{const against=R.claims.filter(c=>c.hypothesis===h.id&&c.verdict!=='inconclusive'&&!(c.verdict==='confirmed'&&['cause','mechanism'].includes(c.type)));
 const held=against.filter(c=>SUP(c)[1]==='good');
 if(held.length&&held.every(c=>rows(c)===0))GAPS.push({sev:'warn',word:'Ruling-out',title:`"${h.title}" was ruled out with queries that returned no data`,meta:'the platform does not count an empty result as confirmed absence',ref:h.id,num:String(held.length),numl:'empty'});
 if(!held.length){const pro=R.claims.filter(c=>c.hypothesis===h.id&&c.verdict==='confirmed'&&c.type!=='refutation'&&SUP(c)[1]==='good').length;
  GAPS.push({sev:'warn',word:'Ruling-out',dec:true,title:`"${h.title}" was ruled out; the platform did not confirm the evidence against it from data`,meta:`${against.length} piece(s) of evidence against · ${pro} confirmed in favor`,ref:h.id,num:String(pro),numl:'in favor'})}});
const failedTasks=Object.entries(R.task_states||{}).filter(([k,v])=>v==='ERROR'&&k!=='remediate').map(([k])=>k);
if(failedTasks.length)GAPS.push({sev:'bad',word:'Run',title:`The investigation did not finish ${failedTasks.length===1?'the step':'the steps'} ${failedTasks.join(', ')}`,meta:'a platform step failed; investigate again to complete it',ref:'VERD',num:'✕',numl:'run'});
{const selEv=chain.filter(c=>c.hypothesis===SEL?.id&&c.type!=='refutation'&&(c.checks||[]).some(k=>k.rule==='SPECIFIC_TO_INCIDENT'));
 if(SEL&&selEv.length&&selEv.every(c=>c.checks.find(k=>k.rule==='SPECIFIC_TO_INCIDENT').result==='FAIL'))GAPS.push({sev:'warn',word:'Context',title:`The evidence for "${SEL.title}" also holds 24 h earlier`,meta:'it may be a standing condition; on its own it does not show why the problem started at this time',ref:SEL.id,num:String(selEv.length),numl:'controls'})}
/* rule: another confirmed hypothesis that explains the symptoms must be ruled out or tied to the chosen cause as its mechanism */
if(SEL)HY.filter(h=>h!==SEL&&h.status==='confirmed'&&!MECH.has(h.id)&&h.explains_symptoms!==false).forEach(h=>GAPS.push({sev:'warn',word:'Other cause',title:`"${h.title}" is also confirmed and is not linked to the selected cause`,meta:(A_whyNot(R,h.id)||h.why||''),ref:SEL.id,num:'2',numl:'causes'}));
/* context signals (Davis, alerts, user detectors, K8s events, SLOs, changes) are context for the agent, not a verdict: no rule judges the answer with them */
if(!chain.length)GAPS.push({sev:'bad',word:'Evidence',title:'No piece of evidence for the selected cause is confirmed by data yet',meta:'',ref:'VERD',num:'0',numl:'links'});
HY.filter(h=>h.status==='not_tested').forEach(h=>GAPS.push({sev:'warn',word:'Not tested',title:`Hypothesis not tested: ${h.title}`,meta:h.why,ref:h.id,num:'—',numl:'no test'}));
HY.filter(h=>h.status==='inconclusive').forEach(h=>GAPS.push({sev:'warn',word:'Open',title:`Left open by the SRE Agent: ${h.title}`,meta:h.why,ref:h.id,num:'—',numl:'no conclusion'}));
R.claims.forEach(c=>{
 const vs=c.verification?.state;
 if(['QUERY_FAILED','REJECTED','NO_EVIDENCE'].includes(vs))GAPS.push({sev:'bad',word:'Query',title:vs==='QUERY_FAILED'?`"${c.title}": the reported query could not be re-run by the platform`:`"${c.title}": no read query was reported for this evidence`,meta:(c.verification?.error||'').slice(0,160),ref:c.id,num:'✕',numl:'query'});
 else if(c.verification?.normalized)GAPS.push({sev:'warn',word:'Query',title:`"${c.title}": the platform adjusted the query's quotes to re-run it`,meta:c.verification.normalized,ref:c.id,num:'~',numl:'query'});
 if(vs==='EMPTY'&&c.verdict==='confirmed'&&c.criterion?.kind!=='absent')GAPS.push({sev:'bad',word:'Data',title:`"${c.title}": the re-run returned no records`,meta:`criterion ${c.criterion?.kind} · ${c.title}`,ref:c.id,num:'0',numl:'records'});
 const VW={confirmed:'confirmed',refuted:'refuted',inconclusive:'inconclusive'};
 const SAY={AGENT_VERDICT_MATCHES_CRITERION:()=>`"${c.title}": recorded as "${VW[c.verdict]||c.verdict}"; on re-run the check came out "${(EV[ev(c)]||['?'])[0].toLowerCase()}"`,
  CAUSE_BEFORE_EFFECT:()=>`"${c.title}": the recorded cause time is after the effect`,DQL_WINDOW_COVERS_CLAIM:()=>`"${c.title}": the query window does not cover the claim's window`,AI_OUTPUT_IN_EVIDENCE:()=>`"${c.title}": the result includes AI-generated text, which the platform does not count as data`,DQL_ABSOLUTE_WINDOW:()=>`"${c.title}": the query has no fixed time window, so the platform cannot re-run it exactly`,DQL_WINDOW_CLOSED:()=>`"${c.title}": the query window was still open at re-run; the result may change`,SPECIFIC_TO_INCIDENT:()=>`"${c.title}": this also holds 24 h earlier, outside the incident`};
 if(c.verification?.unknown_metrics){const hh=HY.find(x=>x.id===c.hypothesis);GAPS.push({sev:hh===SEL&&c.verdict==='confirmed'&&c.type!=='refutation'?'bad':'warn',word:'Metric',dec:!!hh&&(hh===SEL||hh.status==='refuted'),title:`"${c.title}": the metric is not available in this environment`,meta:c.verification.unknown_metrics.join(', ')+(hh?` · hypothesis ${hh.title} (${(HYP[hh.status]||[hh.status])[0].toLowerCase()})`:''),ref:c.id,num:'✕',numl:'metric'})}
 fails(c).filter(k=>k.rule!=='METRIC_EXISTS').forEach(k=>GAPS.push({sev:'warn',word:'Re-run',title:(SAY[k.rule]||(()=>`"${c.title}": ${k.rule}`))(),meta:k.rule==='AGENT_VERDICT_MATCHES_CRITERION'?(c.verification?.criterion_eval?.detail||''):(k.detail||''),ref:c.id,num:'✕',numl:'rule'}));
 if(ev(c)==='NOT_EVALUABLE'&&rows(c)>0)GAPS.push({sev:'neutral',word:'Re-run',title:`"${c.title}": the platform could not apply this check automatically`,meta:c.verification?.criterion_eval?.detail||'',ref:c.id,num:'—',numl:'criterion'});
});
/* decisão do agente: só as regras sobre a escolha da causa e o descarte das alternativas */
const DEC=GAPS.filter(g=>((SEL&&g.ref===SEL.id)||g.ref==='VERD'||g.dec)&&!['Open','Context'].includes(g.word));
const decState=failedTasks.length?['Incomplete run','bad']:!R.selected_root_cause?['No decision','bad']:DEC.some(g=>g.sev==='bad')?['Notes to review','bad']:DEC.some(g=>g.sev==='warn')?['Consistent, with notes','warn']:['Consistent','good'];
/* três estados, cada um de uma regra só */
const linkState=!chain.length?['Not confirmed yet','bad']:provenN===chain.length?['Confirmed','good']:(provenN/Math.max(1,chain.length)>=0.5?['Partly confirmed','warn']:['Not confirmed yet','bad']);
const invState=GAPS.some(g=>g.sev==='bad')?['Open','bad']:GAPS.some(g=>g.sev==='warn')?['Open','warn']:['Closed','good'];
const proofState=failedTasks.length?['Incomplete run','bad']:!R.selected_root_cause?['No cause selected','bad']:linkState[1]!=='good'?linkState:invState[1]==='good'?['Confirmed by data','good']:[GAPS.length===1?'Confirmed, with 1 note':'Confirmed, with notes','warn'];
const reexec=R.claims.filter(c=>['EXECUTED','EMPTY'].includes(c.verification?.state)).length,withRows=R.claims.filter(c=>rows(c)>0).length;
/* trust: the one answer a customer reads first. Verified only when the decision is coherent and every link of the chosen cause holds. */
const firstIssue=(DEC.find(g=>g.sev==='bad')||DEC.find(g=>g.sev==='warn'));
const weak=chain.filter(c=>!proven(c));
const chkF=weak.filter(c=>SUP(c)[0]==='Different on re-run'),rulF=weak.filter(c=>SUP(c)[0]==='Outside platform rules'),unchk=weak,fixedN=chain.filter(c=>c.repair&&proven(c)).length;
const fixedSay=fixedN?` ${fixedN} of them ${fixedN===1?'was':'were'} confirmed after the SRE Agent adjusted the query.`:'';
const weakSay=()=>weak.length?`${weak.length} more ${weak.length===1?'was':'were'} not re-checked automatically.`:'';
/* the seal describes what the platform could confirm from data; it never judges the SRE Agent */
const trust=failedTasks.length?{level:'bad',word:'Confirmation pending',reason:'The investigation did not finish, so the platform has nothing to confirm yet.'}
 :!R.selected_root_cause?{level:'bad',word:'Confirmation pending',reason:'The SRE Agent did not select a root cause in this run.'}
 :(decState[1]==='bad'||linkState[1]==='bad')?{level:'bad',word:provenN?`Evidence ${provenN} of ${chain.length} confirmed`:'Confirmation pending',reason:`The platform re-ran the SRE Agent's queries: ${provenN} of ${chain.length} pieces of evidence for this cause are confirmed by data so far. ${weakSay()}${decState[1]==='bad'?' Notes on the choice of cause are on the Reasoning tab.':''}`}
 :(decState[1]==='good'&&linkState[1]==='good')?{level:'good',word:'Confirmed by data',reason:`The platform re-ran the SRE Agent's queries: all ${chain.length} pieces of evidence for this cause are confirmed by data.${fixedSay}`}
 :{level:'warn',word:'Partly confirmed by data',reason:weak.length?`The platform re-ran the SRE Agent's queries: ${provenN} of ${chain.length} pieces of evidence are confirmed by data. ${weakSay()}${fixedSay}`:`All ${chain.length} pieces of evidence are confirmed by data. Notes on the choice of cause are on the Reasoning tab.`};
/* recommended actions: fixed checks on what each one rests on and on its verification query. They never change the trust label. */
const FIXF=new Set((R.context_signals||R.davis_facts||[]).map(f=>f.id).filter(Boolean));
/* evidence is named by its title, never by its internal id */
const FSIG=Object.fromEntries((R.context_signals||R.davis_facts||[]).map(f=>[f.id,f]));
const evName=id=>Cx[id]?`"${Cx[id].title}"`:FSIG[id]?`the platform signal "${FSIG[id].signal||FSIG[id].title||FSIG[id].category||'context'}"`:'a piece of evidence that is not in this run';
const FIX=(R.remediation||[]).map(a=>{const w=[];const ev=a.evidence||[];if(!ev.length)w.push('No evidence cited');
 ev.forEach(id=>{if(/^F\d+$/.test(id)){if(!FIXF.has(id))w.push('Cites a platform signal that is not in this run');return}
  const c=Cx[id];if(!c){w.push('Cites a piece of evidence that is not in this run');return}
  const r=c.verification?.criterion_eval?.result;if(r==='FAIL')w.push(`${evName(id)} was not confirmed on re-run`);else if(r!=='PASS')w.push(`${evName(id)} was not re-checked automatically`);});
 const v=a.verify;if(!v||!v.dql||!v.criterion)w.push('No check to confirm the fix');
 else if(v.during?.result==='ERROR')w.push('The check query does not run');
 else if(v.during?.result==='PASS')w.push('The check also passes during the problem, so it cannot show the fix worked');
 else if(v.during&&v.during.result!=='FAIL')w.push('The check could not be evaluated during the problem');
 return {...a,warn:[...new Set(w)]}});
return {ctxH,HY,kept,chain,SUP,proven,provenN,GAPS,linkState,invState,proofState,reexec,withRows,SEL,SYM,MECH,DEC,decState,trust,FIX,chkF,rulF,unchk,scopeOff};}
const {ctxH,HY,kept,chain,SUP,proven,provenN,GAPS,linkState,invState,proofState,reexec,withRows,SEL,SYM,MECH,DEC,decState,trust,FIX,chkF,rulF,unchk,scopeOff}=analyze(A);
/* ---------- helpers de desenho ---------- */
const st=(w,k)=>`<span class="st st--${k}">${esc(w)}</span>`;
/* ---------- open questions the SRE Agent left: ask again, ask Assist, or look at the platform data they point at ---------- */
const hasApi=k=>typeof api!=='undefined'&&!!api[k];
function oqTopic(q){
 if(/\b(alert|alerted|alerting|detect(ed|ion)?|threshold|notif)/i.test(q))return{k:'alert',label:'Check the alerting setup'};
 if(/\b(memory|oom|heap|leak|limit)/i.test(q))return{k:'memory',label:'Memory vs limit in Notebooks'};
 if(/\b(error|errors|5\d\d|exception|handler|route|crash|fail)/i.test(q))return{k:'errors',label:'Error logs in Notebooks'};
 return null}
function oqWindow(){const T=Object.values(A.subject?.starts||{}).map(x=>Date.parse(x)).filter(x=>!isNaN(x));if(A.problem_start)T.push(Date.parse(A.problem_start));
 const a=(T.length?Math.min(...T):Date.now()-864e5)-2*36e5,end=Date.parse(A.created_at||'')||Date.now();return{from:new Date(a).toISOString(),to:new Date(Math.max(end,a+36e5)).toISOString()}}
function oqAct(k,q,b){const w=oqWindow();
 if(k==='agent'){if(!api.followUpReady()){b.title='Needs the investigation workflow v4.23: update it on the Overview';return}b.disabled=true;b.textContent='Starting…';try{api.followUp(A,q)}finally{setTimeout(()=>{b.disabled=false;b.textContent='Ask the SRE Agent'},4000)}return}
 if(k==='assist'){const[,ctx]=assistHandoff();api.continueInAssist(`Follow-up on the SRE Agent investigation of ${A.problem} (${problemName()}). The SRE Agent left this question open: "${q}" Help me answer it with platform data.`.slice(0,1500),ctx);return}
 if(k==='alert'){if(document.getElementById('layout')){open('READY');return}qs.set('tab','reasoning');qs.set('sel','READY');api.navigate(qs.toString());return}
 if(k==='memory')api.openNotebook(`timeseries {ws = max(dt.kubernetes.container.memory_working_set), lim = avg(dt.kubernetes.container.limits_memory)}, by:{k8s.namespace.name, k8s.workload.name, k8s.container.name}, from:"${w.from}", to:"${w.to}"
| filter arrayMax(lim) > 0
| fieldsAdd peak_pct_of_limit = 100 * arrayMax(ws) / arrayMax(lim)
| sort peak_pct_of_limit desc
| limit 20`,'Memory vs limit');
 if(k==='errors')api.openNotebook(`fetch logs, from:"${w.from}", to:"${w.to}"
| filter loglevel == "ERROR"
| summarize errors = count(), by:{k8s.namespace.name, k8s.workload.name}
| sort errors desc
| limit 20`,'Error logs')}
// connectors of the situation map, drawn from the laid-out cards (right edge of the origin to left edge of the effect)
function smapWires(){const box=document.getElementById('smap');if(!box||!A.situation)return;const svg=box.querySelector('.smap__wires');box.querySelectorAll('.smap__chip').forEach(x=>x.remove());
 const draw=()=>{const R=box.getBoundingClientRect();svg.setAttribute('width',R.width);svg.setAttribute('height',R.height);svg.querySelectorAll('path.w').forEach(x=>x.remove());box.querySelectorAll('.smap__chip').forEach(x=>x.remove());
  (A.situation.chain||[]).forEach(c=>{const q=x=>`[data-sid="${window.CSS&&CSS.escape?CSS.escape(String(x)):String(x).replace(/["\\]/g,'')}"]`,f=box.querySelector(q(c.from)),t=box.querySelector(q(c.to));if(!f||!t)return;
   const a=f.getBoundingClientRect(),b=t.getBoundingClientRect(),x1=a.right-R.left,y1=a.top+a.height/2-R.top,x2=b.left-R.left-2,y2=b.top+b.height/2-R.top,dx=Math.max(30,(x2-x1)/2);
   const ok=(c.supported_by||[]).length>0,p=document.createElementNS('http://www.w3.org/2000/svg','path');
   // same column (one effect causing another): a loop on the left side, so the wire never crosses a card
   const same=b.left<a.right-4;let cx=(x1+x2)/2,cy=(y1+y2)/2;
   if(same){const lx=Math.min(a.left,b.left)-R.left,sx=a.left-R.left,ex=lx-2,o=36;cx=lx-o;
    p.setAttribute('d',`M ${sx} ${y1} C ${sx-o} ${y1}, ${ex-o} ${y2}, ${ex} ${y2}`);}
   else p.setAttribute('d',`M ${x1} ${y1} C ${x1+dx} ${y1}, ${x2-dx} ${y2}, ${x2} ${y2}`);p.setAttribute('class','w '+(ok?'w--ok':'w--open'));p.setAttribute('marker-end',ok?'url(#smarrow-ok)':'url(#smarrow-open)');svg.appendChild(p);
   const chip=document.createElement('span');chip.className='smap__chip '+(ok?'smap__chip--ok':'');chip.textContent=ok?'confirmed by data':'not re-checked';chip.title=String(c.how||'').replace(/\s*\[(?:[CFH]\d+(?:\s*[–—-]\s*[CFH]?\d+)?(?:\s*[,;]\s*|\s+and\s+)?)+\]/g,'');
   chip.style.left=`${cx}px`;chip.style.top=`${cy}px`;box.appendChild(chip)})};
 draw();if(window.ResizeObserver){if(box._ro)box._ro.disconnect();box._ro=new ResizeObserver(draw);box._ro.observe(box)}}
const fmtT=s=>s?dt(s):'—';
function seriesOf(c){const s=c?.verification?.sample?.[0];if(!s)return null;const k=(c.criterion?.field&&Array.isArray(s[c.criterion.field]))?c.criterion.field:Object.keys(s).find(k=>Array.isArray(s[k])&&s[k].length>3&&typeof s[k][0]==='number');return k&&s.timeframe?{k,a:s[k],t0:Date.parse(s.timeframe.start),t1:Date.parse(s.timeframe.end)}:null}
function chartSvg(s,{w=420,h=120,marks=[],bands=[],color='var(--c1)'}={}){
 const v=s.a.filter(x=>x!=null);const lg=Math.max(...v)/Math.max(1e-9,Math.min(...v.filter(x=>x>0)))>8;const f=x=>lg?Math.log10(Math.max(x,1)):x;const lo=Math.min(...v.map(f)),hi=Math.max(...v.map(f));
 const L=40,R=8,T=marks.length?64:16,B=18,X=ms=>L+(ms-s.t0)/(s.t1-s.t0)*(w-L-R),Y=x=>T+(1-(f(x)-lo)/((hi-lo)||1))*(h-T-B);
 const step=(s.t1-s.t0)/s.a.length;let d='';s.a.forEach((x,i)=>{if(x!=null)d+=(d?'L':'M')+X(s.t0+i*step).toFixed(1)+' '+Y(x).toFixed(1)});
 const span=s.t1-s.t0,NICE=[6e4,3e5,9e5,18e5,36e5,72e5,144e5,216e5,432e5,864e5,1728e5,6048e5];const tick=NICE.find(n=>span/n<=Math.max(3,Math.floor(w/90)))||6048e5;const lblF=x=>span>2*864e5?new Date(x).toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:TZ}):hmz(x);let g='';
 for(let t=Math.ceil(s.t0/tick)*tick;t<=s.t1;t+=tick)g+=`<line class="grid" x1="${X(t)}" x2="${X(t)}" y1="${T}" y2="${h-B}"/><text x="${X(t)}" y="${h-4}" text-anchor="middle">${lblF(t)}</text>`;
 const top=Math.max(...v),bot=Math.min(...v);const fu=x=>x>=1e6?(x/1e6).toFixed(1)+'M':x>=1e3?Math.round(x/1e3)+'k':Math.round(x);
 g+=`<text x="${L-6}" y="${Y(top)+3}" text-anchor="end">${fu(top)}</text><text x="${L-6}" y="${Y(bot)+3}" text-anchor="end">${fu(bot)}</text>`;
 bands.forEach(b=>{const a=X(Date.parse(b.from)),z=X(Date.parse(b.to));if(z>L&&a<w-R)g+=`<rect x="${Math.max(L,a)}" y="${T}" width="${Math.min(w-R,z)-Math.max(L,a)}" height="${h-T-B}" fill="${b.fill}"/><text x="${Math.max(L,a)+4}" y="${T+10}">${esc(b.label)}</text>`});
 g+=`<path d="${d}" fill="none" stroke="${color}" stroke-width="2"/>`;
 let lastX=-99,lane=0;marks.forEach(m=>{const t=Date.parse(m.t);if(!(t>=s.t0&&t<=s.t1))return;const x=X(t);lane=(x-lastX<16)?lane+1:0;lastX=x;const cy=T-4-lane*13;
  g+=`<line x1="${x}" x2="${x}" y1="${cy+5}" y2="${h-B}" stroke="${m.c}" stroke-dasharray="3 3"/><circle cx="${x}" cy="${cy}" r="6" fill="${m.c}"/><text x="${x}" y="${cy+3}" text-anchor="middle" style="fill:#16161d;font-weight:700">${m.n}</text>`});
 return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(s.k)}">${g}</svg>`}
function hl(q){return String(q).split(/("[^"]*")/).map(p=>p.startsWith('"')?`<span class="st2">${esc(p)}</span>`:esc(p).replace(/\b(fetch|timeseries|filter|summarize|fields|by|from|to|interval|matchesPhrase|sort|limit|fieldsAdd|in|not)\b/g,'<span class="kw">$1</span>')).join('')}
function crit(c){const k=c.criterion;if(!k)return'—';if(k.kind==='exists')return`the query returns at least ${k.value??1} record(s)`;if(k.kind==='absent')return'the query returns no records';
 if(k.kind==='ratio')return`${k.aggregate}(${k.field}) after ÷ before ${k.operator} ${k.value} · before ${fmtT(k.before?.from)}–${fmtT(k.before?.to).slice(6)} · after ${fmtT(k.after?.from)}–${fmtT(k.after?.to).slice(6)}`;return`${k.aggregate}(${k.field}) ${k.operator} ${k.value}`}
/* ---------- página ---------- */
/* ---------- simple answer: the default view. One cause, one trust verdict, the few proofs that carry it ---------- */
function evalCrit(c,records){const toMs=v=>v==null?NaN:typeof v==='number'?v:Date.parse(String(v).replace(/(\.\d{3})\d+/,'$1'));
 if(!c||!c.kind)return{result:'NOT_EVALUABLE',detail:'no criterion'};
 if(c.kind==='exists'){const n=records.length;return{result:n>=(Number(c.value)||1)?'PASS':'FAIL',measured:n,detail:`${n} record(s)`}}
 if(c.kind==='absent'){const n=records.length;return{result:n===0?'PASS':'FAIL',measured:n,detail:`${n} record(s)`}}
 const AGG={max:a=>Math.max(...a),min:a=>Math.min(...a),sum:a=>a.reduce((s,x)=>s+x,0),avg:a=>a.reduce((s,x)=>s+x,0)/a.length,first:a=>a[0],last:a=>a[a.length-1],count:a=>a.length};
 const OP={'>':(a,b)=>a>b,'>=':(a,b)=>a>=b,'<':(a,b)=>a<b,'<=':(a,b)=>a<=b,'==':(a,b)=>a===b};const agg=AGG[c.aggregate],op=OP[c.operator];
 if(!agg||!op||c.kind!=='threshold')return{result:'NOT_EVALUABLE',detail:`unsupported criterion (${c.kind} ${c.aggregate} ${c.operator})`};
 const pts=[];for(const r of records){const v=r[c.field];if(Array.isArray(v))v.forEach(x=>{if(x!=null&&!isNaN(Number(x)))pts.push(Number(x))});else if(v!=null&&!isNaN(Number(v)))pts.push(Number(v))}
 if(!pts.length)return{result:'NOT_EVALUABLE',detail:`field "${c.field}" is not in the result`};
 const m=agg(pts),rd=x=>Math.abs(x)>=100?Math.round(x):Math.round(x*100)/100;return{result:op(m,Number(c.value))?'PASS':'FAIL',measured:m,detail:`${c.aggregate}(${c.field}) = ${rd(m)} ${c.operator} ${c.value}`}}
function critText(c){if(!c)return'';return c.kind==='absent'?'no matching records':c.kind==='exists'?`at least ${c.value||1} matching record${(c.value||1)>1?'s':''}`:`${c.aggregate}(${c.field}) ${c.operator} ${c.value}`}
function fixSection(){if(!FIX.length)return A.task_states?.remediate==='ERROR'?`<div class="sp__lbl">How to fix</div><p class="muted sp__ctxnote">The SRE Agent did not return actions for this run (the remediation step was refused). The root cause above is not affected.</p>`:'';
 const res=r=>r==='PASS'?'<span style="color:var(--good)">condition gone</span>':r==='FAIL'?'<span style="color:var(--warn)">condition present</span>':'<span class="muted">not evaluable</span>';
 const cr=c=>typeof api!=='undefined'&&api.fmtCrit?api.fmtCrit(c):critText(c);
 return `<div class="sp__lbl">How to fix <span class="sp__det sp__det--ai">Suggested by the SRE Agent · Check fix measures whether each condition is still present</span><span class="sp__lblact">${FIX.some(a=>a.verify?.dql)?'<button class="sp__q" id="fixCheckAll">Check all fixes</button>':''}${typeof api!=='undefined'&&api.fixExport?'<button class="sp__q" id="fixExport">Export history</button>':''}</span></div>
 <p class="muted sp__ctxnote">Suggestions, not obligations. Every check, every decision and who opened these suggestions is kept in the history below each one.</p><p class="muted sp__ctxnote" id="fixViewed"></p><ul class="sp__list sp__fix">${FIX.map((a,i)=>`<li><span class="sp__n num">${i+1}</span><div>
  <b>${esc(a.action)}</b>
  <span class="muted"><span class="sp__kind sp__kind--${a.kind}">${a.kind==='permanent'?'Permanent':'Immediate'}</span>${a.risk?` · Risk: ${esc(a.risk)}`:''}</span>
  ${a.evidence?.length?(()=>{const items=a.evidence.map(id=>{const c=C[id],f=(A.context_signals||A.davis_facts||[]).find(x=>x.id===id);
     const ok=c?proven(c):!!f;return {ok,t:c?c.title:f?`Platform signal: ${f.signal||f.title||f.category||''}`:'Not in this run',id}});const nOk=items.filter(x=>x.ok).length;
    return `<details class="sp__based"><summary>Based on ${items.length} piece${items.length===1?'':'s'} of evidence · <span class="num">${nOk}</span> confirmed by data</summary><ul>${items.map(x=>`<li><span class="${x.ok?'sp__ok':'sp__x'}" aria-hidden="true">${x.ok?'✓':'○'}</span> ${esc(x.t)}</li>`).join('')}</ul></details>`})():''}
  ${a.verify?.criterion?`<span class="muted">${a.verify.derived_from?`Check built by the platform from "${esc(C[a.verify.derived_from]?.title||'the evidence')}" (the suggested check could not show the fix) · `:''}Fixed when: <span class="num">${esc(cr(a.verify.criterion))}</span>${a.verify.at_analysis?.result==='PASS'?' · <span class="sp__now sp__now--ok">Already gone when analyzed</span>':a.verify.at_analysis?.result==='FAIL'?' · <span class="sp__now">Still present when analyzed</span>':''}</span>`:''}
  ${a.warn.length?`<span class="sp__warn muted">${a.warn.map(esc).join(' · ')}</span>`:''}
  <span class="sp__chk" id="chk${i}"></span>
  <div class="sp__hist" id="hist${i}"></div></div>
  <div class="sp__fixact">${a.verify?.dql&&typeof api!=='undefined'&&api.runDql?`<button class="btn btn--sm" data-chk="${i}">Check fix</button>`:''}${typeof api!=='undefined'&&api.fixNotNeeded?`<button class="btn btn--sm btn--ghost" data-nn="${i}">Not needed</button>`:''}</div></li>`).join('')}</ul>`}
/* history of each suggested fix (shared, append only): checks, decisions and who opened them */
let FIXH=null;
const hT=x=>x?dt(x):'';
function renderFixHist(h){FIXH=h||{};FIX.forEach((a,i)=>{const el=document.getElementById('hist'+i);if(!el)return;const ev=(FIXH[String(i)]||[]);
  let nn=null;for(const e of ev){if(e.kind==='not_needed')nn=e;else if(e.kind==='reopened')nn=null}
  const rows=[`<li><span class="num">${hT(FIXH._suggested||A.created_at)}</span> Suggested by the SRE Agent${a.verify?.at_analysis?` · at analysis: condition ${a.verify.at_analysis.result==='PASS'?'gone':'present'}`:''}</li>`]
   .concat(ev.map(e=>e.kind==='check'?`<li><span class="num">${hT(e.first)}${e.last&&e.last!==e.first?` → ${hT(e.last).slice(11)}`:''}</span> Condition ${e.state==='present'?'still present':e.state==='gone'?'<b style="color:var(--good)">gone</b>':'not evaluated'}${e.measured?` · ${esc(e.measured)}`:''}${e.hint?` · <span class="muted">${esc(e.hint)}</span>`:''}</li>`
    :e.kind==='not_needed'?`<li><span class="num">${hT(e.at)}</span> Marked not needed by ${esc(e.by)}: ${esc(e.reason)}</li>`:`<li><span class="num">${hT(e.at)}</span> Reopened by ${esc(e.by)}</li>`));
  el.innerHTML=`${nn?`<div class="sp__nn">Not needed · ${esc(nn.reason)} · ${esc(nn.by)} <button class="sp__q" data-reopen="${i}">Reopen</button></div>`:''}<details class="sp__based"><summary>History · ${rows.length} entr${rows.length===1?'y':'ies'}</summary><ul class="sp__tl">${rows.join('')}</ul></details>`;
  const b=document.querySelector(`[data-nn="${i}"]`);if(b)b.style.display=nn?'none':''});
 const v=FIXH._viewed||[];const box=document.getElementById('fixViewed');if(box)box.textContent=v.length?`Opened by ${v.map(x=>`${/^dt\.missing/.test(String(x.by||''))?'a user':x.by} (${hT(x.first)})`).join(', ')}`:'';
 document.querySelectorAll('[data-reopen]').forEach(b=>b.onclick=async()=>{b.disabled=true;renderFixHist(await api.fixReopen(A,+b.dataset.reopen))});}
function wireFix(){const has2=k=>typeof api!=='undefined'&&!!api[k];
 if(has2('fixRecordView'))Promise.resolve(api.fixRecordView(A)).then(renderFixHist).catch(()=>{});
 {const ca=document.getElementById('fixCheckAll');if(ca)ca.onclick=()=>document.querySelectorAll('[data-chk]').forEach(b=>b.click())}
 const ex=document.getElementById('fixExport');if(ex)ex.onclick=()=>api.fixExport(A,FIXH||{},FIX.map(a=>({action:a.action})));
 document.querySelectorAll('[data-nn]').forEach(b=>b.onclick=()=>{const i=+b.dataset.nn,el=document.getElementById('hist'+i);
  const pick=document.createElement('div');pick.className='sp__nnpick';pick.innerHTML=`<span class="muted">Why is it not needed?</span>${['Handled another way','Accepted risk','Not applicable'].map(r=>`<button class="sp__q" data-r="${r}">${r}</button>`).join('')}<button class="sp__q" data-r="">Cancel</button>`;
  el.prepend(pick);pick.querySelectorAll('[data-r]').forEach(x=>x.onclick=async()=>{const r=x.dataset.r;pick.remove();if(!r)return;renderFixHist(await api.fixNotNeeded(A,i,r))})});
 document.querySelectorAll('[data-chk]').forEach(b=>b.onclick=async()=>{const i=+b.dataset.chk,a=FIX[i],out=document.getElementById('chk'+i);b.disabled=true;out.innerHTML='<span class="muted">Running the check…</span>';
 try{const n=Date.now(),rm=a.verify.relative_minutes;const recs=await api.runDql(a.verify.dql,rm?{from:new Date(n-rm*60e3).toISOString(),to:new Date(n).toISOString()}:undefined);const e=evalCrit(a.verify.criterion,recs);const t=new Date().toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZone:TZ});
  const f=String(a.verify.criterion.field||''),kk=a.verify.criterion.kind,got=e.measured==null?'':(kk==='absent'||kk==='exists')?`${e.measured} matching record${e.measured===1?'':'s'}`:has2('fmtVal')?api.fmtVal(f,e.measured):(Math.abs(e.measured)>=100?Math.round(e.measured):Math.round(e.measured*100)/100);
  const why=`${got!==''?`now ${got}, `:''}gone when ${has2('fmtCrit')?api.fmtCrit(a.verify.criterion):critText(a.verify.criterion)} · ${t}`;
  out.innerHTML=e.result==='PASS'?`<span style="color:var(--good)">✓ Condition gone${a.verify.during?.result==='FAIL'?': it was present during the problem':''} (${esc(why)})</span>`:e.result==='FAIL'?`<span style="color:var(--warn)">Condition still present (${esc(why)})</span>`:`<span class="muted">Could not evaluate: ${esc(e.detail)}</span>`;
  if(has2('fixRecordCheck')&&(e.result==='PASS'||e.result==='FAIL'))renderFixHist(await api.fixRecordCheck(A,i,e.result==='PASS'?'gone':'present',got===''?'':`now ${got}`.replace(/^now /,''),a.action))}
 catch(err){out.innerHTML=`<span style="color:var(--bad)">The check query failed: ${esc(String(err?.message||err).slice(0,160))}</span>`}finally{b.disabled=false}})}
function ctxSignals(){const F=A.context_signals||A.davis_facts||[];if(!F.length)return '';
 const hh=x=>x?hmz(x):'';const fmt=x=>x==null?'':Math.abs(x)>=100?Math.round(x).toLocaleString('en-US'):String(Math.round(x*100)/100);
 const srcOf=f=>f.source||(f.kind==='change'?'change':'davis_ad');
 const GROUPS=[['davis_ad','Davis anomaly detection'],['davis_alert','Davis alerts'],['custom_alert','Custom alerts'],['user_detector','Your anomaly detectors'],['change','Changes'],['deploy','CI/CD deployments (matched by name)'],['ingested','Ingested events'],['k8s_event','Kubernetes events'],['slo','SLOs']];
 const selCat=SEL?catOf(`${SEL.category||''} ${SEL.title}`):'';
 const what=f=>f.kind==='anomaly'?`Anomaly · ${fmt(f.before)} → ${fmt(f.peak)}${f.ratio?` (${f.ratio}×)`:''}`:f.kind==='no_anomaly'?'No anomaly in the problem window'
  :f.kind==='change'?`Change recorded${f.count>1?` · ${f.count} events`:''}`:f.kind==='event'?`${f.count>1?`${f.count} events`:'1 event'}${f.detail?` · ${f.detail}`:''}`
  :f.kind==='slo'?`${fmt(f.during)}% during the problem${f.before!=null?` · ${fmt(f.before)}% the day before`:''}${f.target!=null?` · target ${f.target}%`:''}`:f.kind==='slo_na'?'Not evaluable for these services':f.kind==='slo_eval'?`${fmt(f.during)}% (${f.status}${f.error_budget!=null?`, error budget ${fmt(f.error_budget)}`:''}) during the problem${f.before!=null?` · ${fmt(f.before)}% the day before`:''}${f.target?` · target ${f.target}%`:''}`:'';
 const row=f=>`<li><span class="sp__t num">${f.onset&&!String(srcOf(f)).startsWith('slo')?dt(f.onset):'—'}</span><div><b>${esc(f.signal)}</b><span class="muted">${what(f)}</span></div><span class="sp__davis">${f.category&&f.category===selCat?'selected cause':esc(f.category||'')}</span></li>`;
 const by=g=>F.filter(f=>srcOf(f)===g);
 const quiet=f=>f.kind==='no_anomaly'||f.kind==='slo_na';
 const sections=GROUPS.filter(([g])=>by(g).length).map(([g,l])=>{const xs=by(g),hot=xs.filter(f=>!quiet(f)),calm=xs.filter(quiet);
  return `<div class="sp__grp">${l} · ${xs.length}</div>${hot.length?`<ul class="sp__list sp__list--tl">${hot.map(row).join('')}</ul>`:''}${calm.length?`<details class="sp__calm"><summary>${calm.length} signal${calm.length===1?'':'s'} with no anomaly in the problem window</summary><ul class="sp__list sp__list--tl">${calm.map(row).join('')}</ul></details>`:''}`}).join('');
 return `<div class="sp__lbl">What the SRE Agent received from the platform <span class="sp__det">From the platform, not AI</span></div><p class="muted sp__ctxnote">Sent with the question: what the platform saw around the problem. The SRE Agent used it to decide what to test; it does not judge the answer.</p>${sections}`}
/** The SRE Agent's answer text: its reason for the cause and its narrative, without the citation marks and the preamble before the first rule. */
/** RCA only: the agent's own words about the root cause, without the hypothesis bookkeeping (Hn, ruled out, other hypotheses) or the severity note. */
const HYPW=/\bH\d+\b|hypothes|hipótes|hipotes|ruled[ -]out|refuted|descartad|not the root cause|não é a causa|key claims?|\bclaims?\b|verification|verificad|passing|absence of (data|evidence)|not evidence of|a correlate|not a driver|alternative|inconclusive/i;
/** Evidence ids the agent cites inline ("(H1 symptoms / C2, C3)", "C7, C8 and C9"): bookkeeping, not part of the cause. */
const STATUS=/\b(PASS|FAIL|FAILED|NOT_EVALUABLE)\b/;
const REFS=t=>t.replace(/\s*\((?=[^()]*\b[CHF]\d+\b)[^()]*\)/g,'').replace(/\b[CFH]\d+(?:\s*(?:,|and|e|&|\/|–|—|-)\s*[CFH]?\d+)*\b/g,'').replace(/\s+([,.;:])/g,'$1').replace(/\(\s*\)/g,'').replace(/ {2,}/g,' ').replace(/\s*\[\s*[,;–—\-\s]*\]/g,'').replace(/\s+([,.;:])/g,'$1');
const OFFSEC=/hypothes|hipótes|ruled|descart|alternativ|other cause|outras causas|severity|severidade/i;
function rcaOnly(md){
 const out=[];let skip=false;
 for(const blk of REFS(String(md||'')).split(/\n{2,}/)){
  const b=blk.trim();if(!b)continue;
  const head=/^#{1,6}\s+(.*)$/.exec(b.split('\n')[0])||/^\*\*([^*]{2,60})\*\*:?\s*$/.exec(b)||/^([A-Z][^.\n]{2,50}):\s*$/.exec(b);
  if(head){skip=OFFSEC.test(head[1]);if(!skip&&!/^(narrativ|narrative|situation analysis|análise|adjudica|evidence assessment|evidence|assessment|avaliação)/i.test(head[1].trim()))out.push(b);continue}
  if(skip||/^[*_\s]*(severity|severidade|avalia[çc][ãa]o de severidade)/i.test(b))continue;
  if(/^\s*([-*•]|\d+\.)\s/.test(b)){const items=b.split('\n').filter(l=>!HYPW.test(l)&&!STATUS.test(l));if(items.length)out.push(items.join('\n'));continue}
  const sents=b.split(/(?<=[.!?])\s+(?=[A-Z*À-Ú])/).filter(s=>!HYPW.test(s)&&!STATUS.test(s));
  if(sents.length)out.push(sents.join(' '));
 }
 return out.join('\n\n').trim();
}
function ansText(){const clean=t=>String(t||'').replace(/\s*\[(?:[CFH]\d+(?:\s*[–—-]\s*[CFH]?\d+)?(?:\s*[,;]\s*|\s+and\s+)?)+\]/g,'').replace(/\s+([,.;])/g,'$1').trim();
 let n=String(A.narrative||'');const k=n.indexOf('\n---');if(k>=0&&k<600)n=n.slice(k+4);n=n.replace(/^\s*(?:I'll|I will|Let me|Com base|Vou)[^\n]*\n+/i,'');
 return {why:rcaOnly(clean(A.selected_root_cause?.why||A.root_cause||'')),narrative:rcaOnly(clean(n)).replace(/^#{1,4}\s+/gm,'##### '),fold:A.subject?.mode==='situation'&&!!A.situation}}
function simplePage(){
 const cut=(t,n)=>{t=String(t||'').replace(/\s+/g,' ').trim();return t.length>n?t.slice(0,n-1)+'…':t};
 const strip=t=>String(t||'').replace(/\s*\[(?:C\d+(?:\s*,\s*)?)+\]/g,'').replace(/\s+([,.;])/g,'$1');
 const rank=c=>({cause:0,mechanism:1,counterfactual:2,observation:3}[c.type]??4)*10-(rows(c)>0?1:0);
 const proofs=chain.filter(proven).sort((a,b)=>rank(a)-rank(b)).slice(0,3);
 const ruled=HY.filter(h=>h.status==='refuted').slice(0,5);
 const wn=A.selected_root_cause?.why_not||{};
 const icon={good:'✓',warn:'◐',bad:'○'}[trust.level];
 const measured=c=>{const k=c.criterion?.kind,n=rows(c),d=c.verification?.criterion_eval?.detail||'';return k==='exists'?`Found ${n} matching record${n===1?'':'s'}`:k==='absent'?'No matching records, as expected':cut(d,90)};
 const why=c=>{const w=SUP(c)[0],d=c.verification?.criterion_eval?.detail||'';const so=scopeOff(c);
  const NR={CAUSE_BEFORE_EFFECT:'the recorded cause time is after the effect',AI_OUTPUT_IN_EVIDENCE:'the result includes AI-generated text, which the platform does not count as data',DQL_WINDOW_COVERS_CLAIM:'the query window does not cover the claim'};
  return w==='Wrong scope'?`On re-run the query also returned other entities besides ${so.named.join(', ')}, so the platform could not isolate this one`
  :w==='Not evaluable'?`The platform could not apply this check automatically${d?` · ${d}`:''}`
  :w==='No window'?'The query has no fixed time window, so the re-run found no data for this period'
  :w==='Unknown metric'?'The metric is not available in this environment'
  :w==='No conclusion'?'Left open by the SRE Agent'
  :w==='Outside platform rules'?`The data matched, but it is not counted because ${fails(c).filter(k=>!SOFT.has(k.rule)).map(k=>NR[k.rule]||(RULE[k.rule]||k.rule).toLowerCase()).join('; ')}`
  :w==='Different on re-run'?`On re-run the platform measured ${d||'a different value'}`
  :d;
  };
 const wl=(xs,ico,cls)=>`<ul class="sp__list">${xs.slice(0,4).map(c=>`<li><span class="${cls}" aria-hidden="true">${ico}</span><div><b>${esc(cut(c.title,80))}</b><span class="muted">${esc(cut(why(c),200))}</span></div>${nb(c)}</li>`).join('')}</ul>`;
 const nb=c=>c.evidence_dql?`<button class="sp__q" data-nb="${c.id}">View query</button>`:'';
 const nCtx=(A.context_signals||A.davis_facts||[]).length;
 // situation analysis: what is happening to the application as a whole, as the SRE Agent concluded, with the platform evidence behind each link
 const S=A.subject?.mode==='situation'?A.situation:null;
 const sStrip=t=>REFS(String(t||'')).replace(/\s*\[(?:[CFH]\d+(?:\s*[–—-]\s*[CFH]?\d+)?(?:\s*[,;]\s*|\s+and\s+)?)+\]/g,'').replace(/\s+([,.;])/g,'$1');
 const sitReport=()=>{if(!S)return A.subject?.mode==='situation'?`<div class="sp__lbl">Situation</div><p class="muted">The SRE Agent gave no situation summary in this run. The evidence below is still available.</p>`:'';
  const P=S.problems||{},ids=(A.subject?.problems||[]).filter(x=>P[x]);
  // the chain decides first (a problem that leads to another is an origin, one that is reached is an effect); the agent's role text only when the chain is silent
  const CH=S.chain||[];const kind=id=>{if(CH.some(c=>c.to===id))return 'effect';if(CH.some(c=>c.from===id))return 'origin';const r=String(P[id]?.role||'');return /origin/i.test(r)?'origin':/effect|caused by/i.test(r)?'effect':'independent'};
  const col=CH.length?{origin:ids.filter(i=>kind(i)==='origin'),effect:ids.filter(i=>kind(i)==='effect'),independent:ids.filter(i=>kind(i)==='independent')}:{origin:[],effect:[],independent:ids};
  // map: origin cards on the left, effect cards on the right, connectors drawn after layout; independent problems in their own lane
  const N=A.subject?.names||{},T=A.subject?.starts||{},O=A.subject?.open||{};
  const sevCls=n=>/critical|major/i.test(n||'')?'bad':/minor/i.test(n||'')?'warn':'neutral';
  const when=iso=>dt(iso);
  const card=(id,k)=>{const e=P[id]||{};return `<div class="scard scard--${k}${!CH.length&&/origin/i.test(e.role||'')?' scard--origin':''}" data-sid="${esc(id)}">
    <div class="scard__top">${e.severity_name?st(e.severity_name,sevCls(e.severity_name)):'<span class="muted">Severity not set</span>'}<span class="scard__id num">${esc(id)}</span>${O[id]?'<span class="scard__open">Open</span>':''}</div>
    ${N[id]?`<div class="scard__name" title="${esc(N[id])}">${esc(cut(N[id],56))}</div>`:''}
    <div class="scard__meta">${T[id]?`started ${esc(when(T[id]))} · `:''}${esc(CH.length?(k==='origin'?'origin':k==='effect'?'effect':'independent'):cut(REFS(String(e.role||'separate')),40))}</div></div>`};
  const byStart=xs=>[...xs].sort((a,b)=>(Date.parse(T[a])||0)-(Date.parse(T[b])||0));
  const lanes=(col.origin.length||col.effect.length)?`<div class="smap__lane">
     <div class="smap__col"><div class="smap__hd">Origin</div>${byStart(col.origin).map(id=>card(id,'origin')).join('')||'<p class="muted">No origin identified</p>'}</div>
     <div class="smap__gut" aria-hidden="true"></div><div class="smap__col"><div class="smap__hd">Effects</div>${byStart(col.effect).map(id=>card(id,'effect')).join('')||'<p class="muted">No effect on the other problems</p>'}</div></div>`:'';
  const svg=`<div class="smap" id="smap">${lanes}<svg class="smap__wires" aria-hidden="true"><defs><marker id="smarrow-ok" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 1L9 5L0 9z" style="fill:var(--info)"/></marker><marker id="smarrow-open" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 1L9 5L0 9z" style="fill:var(--border-2)"/></marker></defs></svg>
    ${col.independent.length?`<div class="smap__ind${CH.length?'':' smap__ind--all'}"><div class="smap__hd">${CH.length?'Independent · only coincide in time':'Separate causes · no problem causes another'}</div><div class="smap__row">${byStart(col.independent).map(id=>card(id,'independent')).join('')}</div></div>`:''}</div>`;
  const ok=new Set(S.supported_by||[]),cited=(S.claim_ids||[]).length;
  const seal=!cited?'':ok.size===cited?st('Confirmed by data','good'):ok.size?st('Partly confirmed by data','warn'):st('Confirmation pending','neutral');
  const inv=typeof api!=='undefined'&&api.investigate;
  return `<div class="sp__lbl">Situation report <span class="sp__det sp__det--ai">SRE Agent · ${ids.length} open problems · ${(A.subject?.problems||[]).join(', ')}</span>${typeof api!=='undefined'&&api.download?'<button class="sp__q" id="sitExport" style="margin-left:auto">Export report</button>':''}</div>
   <div class="sp__sit"><p class="sp__sitsum">${esc(sStrip(S.summary||''))} ${seal}</p>${S.impact?`<p class="muted"><b>Impact:</b> ${esc(sStrip(S.impact))}</p>`:''}${svg}
   ${(S.chain||[]).length?`<ul class="sp__list sp__list--plain">${S.chain.map(c=>`<li><span aria-hidden="true">${(c.supported_by||[]).length?'→':'⇢'}</span><div><b>${esc(c.from)} → ${esc(c.to)}</b><span class="muted">${esc(sStrip(c.how||''))}${(c.supported_by||[]).length?' · confirmed by data':' · not re-checked automatically'}</span></div></li>`).join('')}</ul>`:''}
   ${(S.actions||[]).length?`<div class="sp__lbl">What to do first</div><ol class="sp__acts">${S.actions.sort((a,b)=>a.order-b.order).map(a=>`<li>${esc(sStrip(a.action))}${a.problems.length?` <span class="muted">(${esc(a.problems.join(', '))})</span>`:''}</li>`).join('')}</ol>`:''}
   <div class="sp__lbl">Each problem</div><ul class="sp__list sp__list--plain">${ids.map(id=>{const e=P[id];return `<li><span aria-hidden="true">${kind(id)==='origin'?'◆':kind(id)==='effect'?'▲':'○'}</span><div><b>${esc(id)} · ${esc(REFS(String(e.role||kind(id))))}${e.severity_name?' · '+esc(e.severity_name):''}</b><span class="muted">${esc(sStrip(e.why||''))}</span></div>${inv&&kind(id)!=='effect'?`<button class="sp__q" data-inv-alone="${esc(id)}" title="A full root-cause analysis of this problem on its own">Investigate alone</button>`:''}</li>`}).join('')}</ul>
   ${(S.open_questions||[]).length?`<div class="sp__lbl">Still open</div><ul class="sp__list sp__list--plain">${S.open_questions.map((q,i)=>{const t=oqTopic(q);return `<li><span aria-hidden="true">?</span><div><span>${esc(sStrip(q))}</span><div class="sp__oqa">${hasApi('followUp')?`<button class="btn btn--sm" data-oq="${i}" data-oqk="agent"${' title="A new SRE Agent run on the same problems, focused on this question"'}>Ask the SRE Agent</button>`:''}${hasApi('continueInAssist')?`<button class="btn btn--sm" data-oq="${i}" data-oqk="assist">Ask Assist</button>`:''}${t&&(t.k==='alert'||hasApi('openNotebook'))?`<a class="lnk" href="#" data-oq="${i}" data-oqk="${t.k}">${t.label}</a>`:''}</div></div></li>`}).join('')}</ul>`:''}</div>`};
 const sitText=()=>{if(!S)return '';const P=S.problems||{};const L=[`Situation report · ${A.problem} · ${A.created_at||''}`,`Problems: ${(A.subject?.problems||[]).join(', ')}`,'',sStrip(S.summary||''),S.impact?`Impact: ${sStrip(S.impact)}`:'','','Chain:'];
  (S.chain||[]).forEach(c=>L.push(`  ${c.from} -> ${c.to}: ${sStrip(c.how||'')}${(c.supported_by||[]).length?' (confirmed by data)':' (not re-checked automatically)'}`));if(!(S.chain||[]).length)L.push('  no link between the problems');
  L.push('','Each problem:');Object.entries(P).forEach(([id,e])=>L.push(`  ${id} · ${e.role||''}${e.severity_name?' · '+e.severity_name:''}: ${sStrip(e.why||'')}`));
  L.push('','What to do first:');(S.actions||[]).forEach(a=>L.push(`  ${a.order}. ${sStrip(a.action)}${a.problems.length?` (${a.problems.join(', ')})`:''}`));
  if((S.open_questions||[]).length){L.push('','Still open:');S.open_questions.forEach(q=>L.push(`  - ${sStrip(q)}`))}
  L.push('',`Analysis by the Dynatrace SRE Agent; links marked "confirmed by data" were re-checked by the platform. Run ${A.execution_id||''}.`);return L.join('\n')};
 document.getElementById('ivbody').innerHTML=`<div class="sp">
  ${sitReport()}
  ${typeof api!=='undefined'&&api.renderAnswer?'<div class="pc-strato" id="ansBody"></div>':`<div class="quote" style="white-space:pre-line">${esc(ansText().narrative||ansText().why)}</div>`}
 </div>`;
 smapWires();
 {const ab=document.getElementById('ansBody');if(ab)api.renderAnswer(ab,ansText())}
 document.querySelectorAll('[data-inv-alone]').forEach(b=>b.onclick=()=>{b.disabled=true;b.textContent='Starting…';api.investigate(b.dataset.invAlone)});
 {const ex=document.getElementById('sitExport');if(ex)ex.onclick=()=>api.download(`situation-${A.problem}-${String(A.execution_id||'').slice(0,8)}.txt`,sitText())}
 document.querySelectorAll('[data-oq]').forEach(b=>b.onclick=ev=>{ev.preventDefault();oqAct(b.dataset.oqk,sStrip(((S.open_questions_utc||S.open_questions)||[])[+b.dataset.oq]||''),b)});
 document.querySelectorAll('[data-nb]').forEach(b=>b.onclick=()=>{const c=C[b.dataset.nb];if(typeof api!=='undefined'&&api.openNotebook)api.openNotebook(c.evidence_dql,c.title)});
}
function page(){
 const sel=qs.get('sel');document.getElementById('ivbody').classList.add('ivbody--inv');
 const pct=chain.length?Math.floor(100*provenN/chain.length):0,conf=A.confidence!=null?Math.round(A.confidence*100):null;
 const pillCls={good:'pill--healthy',warn:'pill--warning',bad:'pill--critical',neutral:'pill--neutral'}[proofState[1]];
 const rc=A.claims.find(c=>!HY.some(h=>(h.claim_ids||[]).includes(c.id))&&!SYM.has(c.id));
 const rs=rc?.verification?.sample?.[0]||{};
 const html=`
 <header class="ihead">
  <div class="ihead__row"><span class="pill ${pillCls}">${esc(proofState[0])}</span>
   ${A.pipeline?`<span class="src src--agent">${esc(A.pipeline)}</span>`:''}${A.triage_fallback?`<span class="pill pill--warning">Default triage: the agent did not finish triage</span>`:''}<span class="muted">Started <b class="num">${esc(dt(A.created_at))}</b> · <b class="num">${(A.steps||[]).length}</b> agent steps · <b class="num">${reexec}</b> queries re-run</span>
</div>
  <div class="ihead__row ihead__meta">
   <span>Problem: <a class="lnk" href="#" data-ref="${rc?rc.id:'READ'}">${esc(A.problem)}</a></span><span class="sepv"></span>
   <span>Path proof <b class="num">${provenN}/${chain.length}</b> ${st(linkState[0],linkState[1])}</span><span class="sepv"></span>
   <span>Choice of cause ${DEC.length?`<a class="lnk" href="#" data-dec="1">${st(decState[0],decState[1])}</a>`:st(decState[0],decState[1])}</span><span class="sepv"></span>
   <span>Agent confidence <b class="num">${conf??'—'}%</b> · measured proof <b class="num">${pct}%</b></span><span class="sepv"></span>
   <span>RCA readiness <a class="lnk" href="#" data-ready="1" id="readyLnk"><span class="muted">checking…</span></a></span>
  </div>
 </header>
 <div class="ibody">
  <aside class="ileft">
   <div class="itabs" role="tablist"><button role="tab" data-tab="steps" aria-selected="true">Steps <span class="num muted">${(A.steps||[]).length}</span></button><button role="tab" data-tab="gaps" aria-selected="false">Notes <span class="num muted">${GAPS.length}</span></button><button class="icollapse" id="icollapse" aria-label="Collapse panel" title="Collapse panel to see the canvas">«</button></div>
   <button class="iexpand" id="iexpand" aria-label="Expand panel" title="Expand panel">»<span>Steps · Notes</span></button>
   <div class="ipane" id="ipane"></div>
   <div class="iask"><button class="btn btn--primary" id="replayBtn">Replay investigation</button><button class="btn" id="readbtn">Full agent answer</button><button class="btn" id="assistBtn" title="Opens Dynatrace Assist with this verified analysis as context; you continue the conversation there">Continue in Assist</button></div>
  </aside>
  <main class="icanvas" id="icanvas">
   <div class="zoom"><button class="icobtn" id="zi" aria-label="Zoom in">+</button><button class="icobtn" id="zo" aria-label="Zoom out">−</button><button class="icobtn" id="zr" aria-label="Fit to view">⤢</button><button class="icobtn" id="zf" aria-label="Full screen" title="Full screen (Esc to leave)">⇱</button><button class="icobtn" id="zp" aria-label="Replay the investigation" title="Replay how the agent got there, step by step">▶</button><button class="icobtn" id="zl" aria-label="${TREE_LAYOUT==='lanes'?'Show as tree':'Show as lanes'}" title="${TREE_LAYOUT==='lanes'?'Show hypotheses side by side (tree)':'Show one hypothesis per row (lanes)'}">${TREE_LAYOUT==='lanes'?'⫼':'☰'}</button></div>
   <div class="ilegend" id="ilegend"><span class="t">Hypotheses</span>${[['confirmed','Kept','good'],['inconclusive','Inconclusive','warn'],['refuted','Ruled out','neutral']].map(([s,w,k])=>`<label><input type="checkbox" data-f="${s}" checked> ${st(w,k)}</label>`).join('')}<span class="t" style="margin-left:10px">Evidence</span><span>${st('Supports','good')}</span><span>${st('Not confirmed on re-run','neutral')}</span></div>
   <div class="ivp" id="ivp">${treeCard()}</div>
   <div class="replay ireplay" id="replayBox">Select Replay investigation or a step to follow the agent.</div>
  </main>
 </div>`;
 document.getElementById('ivbody').innerHTML=html;
 document.querySelectorAll('[data-ref]').forEach(e=>{e.addEventListener('click',ev=>{ev.preventDefault();ev.stopPropagation();(e.dataset.node==='CONC'&&typeof goTab==='function'?goTab('fix'):open(e.dataset.ref))});e.addEventListener('keydown',ev=>{if((ev.key==='Enter'||ev.key===' ')&&e.getAttribute('role')==='button'){ev.preventDefault();(e.dataset.node==='CONC'&&typeof goTab==='function'?goTab('fix'):open(e.dataset.ref))}})});
 document.getElementById('readbtn').onclick=()=>open('READ');
 {const ab=document.getElementById('assistBtn');if(ab)ab.hidden=true}
 document.querySelectorAll('[data-dec]').forEach(e=>e.onclick=ev=>{ev.preventDefault();goTab('notes')});
 document.querySelectorAll('[data-ready]').forEach(e=>e.onclick=ev=>{ev.preventDefault();open('READY')});
 document.querySelectorAll('[data-notes]').forEach(e=>e.onclick=ev=>{ev.preventDefault();goTab('notes')});
 loadReadiness();
 leftTab('steps');document.querySelectorAll('.itabs button[data-tab]').forEach(b=>b.onclick=()=>leftTab(b.dataset.tab));
 wireTree();wireCanvas();
 document.querySelectorAll('#rtree .r-fold').forEach(b=>{const n=b.textContent;b.onclick=e=>{e.stopPropagation();
  const [el,cls]=b.dataset.sym?[b.closest('.lg__sym'),'lg__sym--folded']:b.dataset.more?[b.closest('.r-col'),'r-col--brief']:[b.closest('.r-col'),'r-col--folded'];
  const f=el.classList.toggle(cls);b.textContent=f?n:'hide ◂';if(window.__pcUser)drawEdges();else fitZ()}});
 if(sel)open(sel,false)}
const short=(s,n=34)=>{s=String(s||'');return s.length>n?s.slice(0,n-1)+'…':s};
const cname=id=>C[id]?C[id].title:id;
const hname=id=>(HY.find(h=>h.id===id)||(ctxH&&ctxH.id===id?ctxH:null))?.title||id;
function cite(s){return esc(s).replace(/\[(C\d+)\]/g,(m,id)=>`<button class="citeb" data-jump="${id}" title="${esc(cname(id))}">↗ ${esc(short(cname(id),28))}</button>`)}
function leftTab(k){document.querySelectorAll('.itabs button[data-tab]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.tab===k)));const p=document.getElementById('ipane');
 if(k==='resp'){
  const cut=(t,n=160)=>{t=String(t||'').replace(/\s+/g,' ').trim();return t.length>n?t.slice(0,n-1)+'…':t};
  const sup=chain.filter(proven),con=chain.filter(c=>!proven(c));
  const ruled=HY.filter(h=>h.status==='refuted'||h.status==='not_tested');
  const wn=A.selected_root_cause?.why_not||{};
  const openPts=(DEC.length?DEC:GAPS).filter(g=>g.sev!=='neutral').slice(0,3);
  const item=(id,mark,title,sub)=>`<li><button class="ans__item" data-jump="${id}"><span class="ans__mk">${mark}</span><span><span class="ans__t">${esc(cut(title,70))}</span>${sub?`<span class="ans__s">${esc(cut(sub,110))}</span>`:''}</span></button></li>`;
  // severity: Dynatrace's value is the record; the SRE Agent's reassessment after the analysis sits next to it, with the evidence it cites
  const CX=Object.fromEntries((A.claims||[]).map(c=>[c.id,c])); // claims of this answer by id
  // joint investigation: are the problems related, and each problem's role, as the SRE Agent concluded with the platform evidence it cites
  const relBlock=()=>{const R=A.relationship;if(!R)return `<div class="ans__lbl">Relationship</div><p class="ans__p muted">The SRE Agent gave no relationship verdict in this run.</p>`;
   const ids=(R.claim_ids||[]).filter(id=>CX[id]),ok=new Set(R.supported_by||[]);
   const seal=!ids.length?null:ok.size===ids.length?['Confirmed by data','good']:ok.size?['Partly confirmed by data','warn']:['Confirmation pending','neutral'];
   const word={related:'Related','partly related':'Partly related',unrelated:'Not related'}[R.verdict]||'No verdict';
   const per=Object.entries(R.problems||{});
   // map of the agent's conclusion: one node per problem (in the order asked), an arrow for "caused by", a line between problems that share a cause
   // map of the agent's conclusion, read top-down: each cause, the problems it explains (origin before its effects, with how one led to the other), then the problems with a separate cause
   const relMap=()=>{const ids=(A.subject?.problems||[]).filter(x=>R.problems?.[x]);if(ids.length<2)return '';
    const P=R.problems,HYx=Object.fromEntries((A.hypotheses||[]).map(h=>[h.id,h])),clean=t=>String(t||'').replace(/\s*\[(?:[CFH]\d+(?:\s*[–—-]\s*[CFH]?\d+)?(?:\s*[,;]\s*|\s+and\s+)?)+\]/g,'').replace(/\s+([,.;])/g,'$1').trim();
    const links=[];ids.forEach(id=>{const m=String(P[id].role||'').match(/(?:caused by|effect of)\s+(P-\d+)/i);if(m&&ids.includes(m[1]))links.push({a:m[1],b:id})});
    (A.situation?.chain||[]).forEach(c=>{if(ids.includes(c.from)&&ids.includes(c.to)){const l=links.find(x=>x.a===c.from&&x.b===c.to);if(l)Object.assign(l,{how:c.how,ok:(c.claim_ids||[]).length&&(c.claim_ids||[]).every(i=>(c.supported_by||[]).includes(i))});else links.push({a:c.from,b:c.to,how:c.how,ok:(c.claim_ids||[]).length&&(c.claim_ids||[]).every(i=>(c.supported_by||[]).includes(i))})}});
    // groups: one per cause (hypothesis); a problem without one is its own group
    const groups=[];ids.forEach(id=>{const h=P[id].hypothesis||`own:${id}`;let g=groups.find(x=>x.h===h);if(!g)groups.push(g={h,ids:[]});g.ids.push(id)});
    const ind=id=>/independent/i.test(P[id].role||'');
    groups.sort((x,y)=>Number(x.ids.every(ind))-Number(y.ids.every(ind))||y.ids.length-x.ids.length);
    const depth=id=>{let d=0,cur=id,seen=new Set();for(;;){const l=links.find(x=>x.b===cur);if(!l||seen.has(l.a))return d;seen.add(cur);cur=l.a;d++}};
    const SEVC={Critical:'#ff999c',Major:'#eea83f',Minor:'#d9c55a'};
    const HST={confirmed:['Kept','good'],refuted:['Ruled out','neutral'],inconclusive:['Inconclusive','warn'],not_tested:['Not tested','neutral']};
    const roleWord=id=>{const r=String(P[id].role||'');return /origin/i.test(r)?'Origin':/effect|caused by/i.test(r)?'Effect':/shared/i.test(r)?'Same cause':/independent/i.test(r)?'Independent':r||'Role not stated'};
    const node=id=>{const e=P[id],c=SEVC[e.severity_name]||'#8a93a3';return `<div class="rm__node rm__node--${roleWord(id).toLowerCase().replace(/\s+/g,'-')}" style="--sev:${c}" title="${esc(clean(e.why))}">
      <div class="rm__nhd"><b class="num">${esc(id)}</b><span class="rm__role">${esc(roleWord(id))}</span>${e.severity_name?`<span class="rm__sev">${esc(e.severity_name)}</span>`:''}</div>
</div>`};
    const edge=l=>`<div class="rm__edge${l.ok?' rm__edge--ok':''}" title="${esc(clean(l.how))}"><span class="rm__arrow" aria-hidden="true">↓</span><span><b>causes</b>${l.ok?` <span class="rm__ok">✓ data</span>`:''}</span></div>`;
    const sharedEdge=`<div class="rm__edge rm__edge--same"><span class="rm__arrow" aria-hidden="true">┆</span><span>same cause</span></div>`;
    const out=groups.map((g,gi)=>{const h=HYx[g.h],hs=h&&HST[h.status],sep=gi>0&&g.ids.every(ind);
      const order=[...g.ids].sort((x,y)=>depth(x)-depth(y));
      const body=order.map((id,i)=>{if(!i)return node(id);const l=links.find(x=>x.b===id&&order.slice(0,i).includes(x.a));return (l?edge(l):sharedEdge)+node(id)}).join('');
      return `${sep?'<div class="rm__sep"><span>not related</span></div>':''}<section class="rm__grp">
       <div class="rm__cause"><span class="rm__clbl">Cause</span><span class="rm__ct" title="${esc(h?clean(h.title):'')}">${esc(h?cut(clean(h.title).replace(/\s*\((?:P-\d+(?:,\s*)?)+(?:\s*only)?\)/g,''),48):'Not stated')}</span>${hs?` ${st(hs[0],hs[1])}`:''}</div>
       <div class="rm__flow">${body}</div></section>`}).join('');
    return `<div class="rm" role="img" aria-label="Relationship map as the SRE Agent concluded">${out}</div>`};
   const map=relMap();return `<div class="ans__lbl">Relationship</div><p class="ans__p"><b>${esc(word)}</b>${seal?' '+st(seal[0],seal[1]):''}</p>${map}${!map&&R.why?`<p class="ans__p">${esc(cut(String(R.why).replace(/\s*\[(?:[CFH]\d+(?:\s*[–—-]\s*[CFH]?\d+)?(?:\s*[,;]\s*|\s+and\s+)?)+\]/g,'').replace(/\s+([,.;])/g,'$1'),300))}</p>`:''}
    ${!map&&per.length?`<ul class="ans__list">${per.map(([pid,e])=>`<li><div class="ans__item" style="cursor:default"><span class="ans__mk">${markInline(/independent/i.test(e.role||'')?'neutral':'good')}</span><span><span class="ans__t">${esc(pid)} · ${esc(REFS(String(e.role||'role not stated')))}${e.severity_name?` · ${esc(e.severity_name)}`:''}</span>${e.why?`<span class="ans__s">${esc(cut(String(e.why).replace(/\s*\[(?:[CFH]\d+(?:\s*[–—-]\s*[CFH]?\d+)?(?:\s*[,;]\s*|\s+and\s+)?)+\]/g,''),140))}</span>`:''}</span></div></li>`).join('')}</ul>`:''}
    ${ids.length?`<div class="ans__lbl">Evidence for the relationship <span class="num muted">${ids.length}</span></div><ul class="ans__list">${ids.map(id=>item(id,markInline(ok.has(id)?'good':'neutral'),CX[id].title,'')).join('')}</ul>`:''}`};
  const sevBlock=()=>{const S=A.severity;if(A.subject?.kind==='joint')return '';if(!S||(S.assessed==null&&S.dynatrace==null))return '';
   const dt=S.dynatrace_name||'Not set',ch=S.change;
   const ids=(S.claim_ids||[]).filter(id=>CX[id]),ok=new Set(S.supported_by||[]);
   const seal=!ids.length?null:ok.size===ids.length?['Confirmed by data','good']:ok.size?['Partly confirmed by data','warn']:['Confirmation pending','neutral'];
   const head=ch==='raise'||ch==='lower'||ch==='set'?`<b>${esc(S.assessed_name)}</b> <span class="muted">after the SRE Agent analysis · ${esc(dt)} by Dynatrace</span>`
     :ch==='keep'?`<b>${esc(dt)}</b> <span class="muted">by Dynatrace · kept after the SRE Agent analysis</span>`:`<b>${esc(dt)}</b> <span class="muted">by Dynatrace</span>`;
   return `<div class="ans__lbl">Severity</div><p class="ans__p">${head}${seal?' '+st(seal[0],seal[1]):''}</p>${S.why?`<p class="ans__p muted">${esc(cut(String(S.why).replace(/\s*\[(?:[CFH]\d+(?:\s*[–—-]\s*[CFH]?\d+)?(?:\s*[,;]\s*|\s+and\s+)?)+\]/g,'').replace(/\s+([,.;])/g,'$1'),220))}</p>`:''}${ids.length?`<ul class="ans__list">${ids.map(id=>item(id,markInline(ok.has(id)?'good':'neutral'),CX[id].title,'')).join('')}</ul>`:''}`};
  p.innerHTML=`<div class="ans">
   ${A.subject?.kind==='joint'?`<div class="ans__q muted">Asked: investigate together ${esc((A.subject.problems||[]).join(', '))} and say whether they are related.</div>${relBlock()}`:`<div class="ans__q muted">Asked: investigate the root cause of ${esc(A.problem)}.</div>`}
   <div class="ans__lbl">${A.subject?.kind==='joint'?'Main root cause':'Root cause'}</div>
   <div class="ans__rc">${esc(cut(A.root_cause||SEL?.title||'No cause selected',140))}</div>
   <div class="ans__chips">${st('Decision: '+decState[0],decState[1])}${st(`Proof ${provenN}/${chain.length}`,linkState[1])}<span class="muted">Agent confidence <b class="num">${A.confidence!=null?Math.round(A.confidence*100)+'%':'—'}</b></span></div>
   ${A.selected_root_cause?.why?`<div class="ans__lbl">Why</div><p class="ans__p">${esc(cut(A.selected_root_cause.why.replace(/\s*\[(?:C\d+(?:\s*,\s*)?)+\]/g,'').replace(/\s+([,.;])/g,'$1'),200))}</p>`:''}
   ${sevBlock()}
   ${sup.length?`<div class="ans__lbl">Supported by the platform <span class="num muted">${sup.length}</span></div><ul class="ans__list">${sup.map(c=>item(c.id,markInline('good'),c.title,c.verification?.criterion_eval?.detail)).join('')}</ul>`:''}
   ${con.length?`<div class="ans__lbl">Does not hold <span class="num muted">${con.length}</span></div><ul class="ans__list">${con.map(c=>item(c.id,markInline(SUP(c)[1]),c.title,`${SUP(c)[0]} · ${c.verification?.criterion_eval?.detail||c.verification?.state||''}`)).join('')}</ul>`:''}
   ${ruled.length?`<div class="ans__lbl">Ruled out <span class="num muted">${ruled.length}</span></div><ul class="ans__list">${ruled.map(h=>item(h.id,markInline('neutral'),h.title,wn[h.id]||h.why)).join('')}</ul>`:''}
   ${openPts.length?`<div class="ans__lbl">Open points</div><ul class="ans__list">${openPts.map(g=>item(g.ref,markInline(g.sev),g.title,'')).join('')}</ul>`:''}
  </div>`;
  p.querySelectorAll('.ans__item').forEach(b=>b.onclick=()=>{const id=b.dataset.jump;if(id==='VERD')open('VERD');else focusNode(id)})}
 else if(k==='steps'){p.innerHTML=`<ol class="tl">${(A.steps||[]).map(s=>`<li><button class="tlrow" data-s="${s.n}"><span class="num muted">${s.n}</span><span><b>${esc(s.action)}</b><span class="muted" style="display:block;margin-top:2px">${esc(s.outcome)}</span><span class="tlc">${(s.claim_ids||[]).filter(i=>C[i]).map(i=>`<span>${esc(short(C[i].title,30))} ${st(...SUP(C[i]))}</span>`).join('')}</span></span></button></li>`).join('')}</ol>`;
  p.querySelectorAll('.tlrow').forEach(b=>b.onclick=()=>{const btn=document.querySelector(`.stepbtn[data-s="${b.dataset.s}"]`);btn?.click();p.querySelectorAll('.tlrow').forEach(x=>x.classList.toggle('on',x===b&&btn?.classList.contains('on')))})}
 else{p.innerHTML=GAPS.length?GAPS.map(g=>`<button class="gaprow" data-ref="${g.ref}">${st(g.word,g.sev)}<span>${esc(g.title)}</span><span class="muted">${esc(g.meta)}</span></button>`).join(''):`<p class="muted">No open points. The investigation closes.</p>`;
  p.querySelectorAll('[data-ref]').forEach(e=>e.onclick=()=>open(e.dataset.ref))}
 p.querySelectorAll('.citeb').forEach(b=>b.onclick=()=>focusNode(b.dataset.jump))}
function focusNode(id){const n=document.querySelector(`#rtree [data-node="${id}"]`);if(!n)return;const cv=document.getElementById('icanvas').getBoundingClientRect(),r=n.getBoundingClientRect();ZV.x+=cv.left+cv.width/2-(r.left+r.width/2);ZV.y+=cv.top+cv.height/2-(r.top+r.height/2);applyZ();n.classList.add('now');setTimeout(()=>n.classList.remove('now'),1600);open(id)}
let ZV={x:0,y:0,k:1};
function applyZ(){const v=document.getElementById('ivp');if(v)v.style.transform=`translate(${ZV.x}px,${ZV.y}px) scale(${ZV.k})`}
function lanesWidth(){const cv=document.getElementById('icanvas'),tr=document.getElementById('rtree'),vp=document.getElementById('ivp');if(!cv||!tr||!vp||!tr.classList.contains('rtree--lanes'))return;const w=Math.max(1180,(cv.clientWidth-90)/(ZV.k||1))+'px';if(vp.style.width!==w){vp.style.width=w;drawEdges()}}
function fitZ(){const cv=document.getElementById('icanvas'),tr=document.getElementById('rtree');if(!cv||!tr)return;const vp=document.getElementById('ivp');if(tr.classList.contains('rtree--lanes')){const H=cv.clientHeight-112;let k=Math.max(1,Math.min(1.25,Math.floor((cv.clientWidth-90)/1180*100)/100));const kMin=cv.clientWidth>=1300?1:.86;for(;k>kMin;k=Math.round((k-.02)*100)/100){vp.style.width=Math.max(1180,(cv.clientWidth-90)/k)+'px';if(tr.scrollHeight*k<=H)break}k=Math.max(.8,Math.min(k,1.25,Math.max(1,(cv.clientWidth-70)/1180)));
  vp.style.width=Math.max(1180,(cv.clientWidth-90)/k)+'px';ZV={k,x:60,y:12};applyZ();drawEdges();return}vp.style.width='';const w=tr.scrollWidth,h=tr.scrollHeight;const k=Math.max(.5,Math.min(1,(cv.clientWidth-200)/w));ZV={k,x:Math.max(10,(cv.clientWidth-w*k)/2-60),y:16};applyZ()}
function wireCanvas(){const cv=document.getElementById('icanvas');let dr=null;cv.addEventListener('scroll',()=>{if(cv.scrollTop||cv.scrollLeft){cv.scrollTop=0;cv.scrollLeft=0}});let rz=null,last='';window.__pcUser=false;new ResizeObserver(()=>{const d=cv.clientWidth+'x'+cv.clientHeight;if(d===last)return;last=d;clearTimeout(rz);rz=setTimeout(()=>{if(!window.__pcUser&&document.querySelector('#rtree.rtree--lanes'))fitZ();else lanesWidth()},60)}).observe(cv);
 cv.addEventListener('mousedown',e=>{if(e.button!==0||e.target.closest('.rnode,.zoom,.ilegend,button,input,label'))return;e.preventDefault();getSelection()?.removeAllRanges();dr={x:e.clientX-ZV.x,y:e.clientY-ZV.y};window.__pcUser=true;cv.classList.add('drag')});
 addEventListener('mousemove',e=>{if(dr){ZV.x=e.clientX-dr.x;ZV.y=e.clientY-dr.y;applyZ()}});addEventListener('mouseup',()=>{dr=null;cv.classList.remove('drag')});
 cv.addEventListener('wheel',e=>{e.preventDefault();window.__pcUser=true;const dy=e.deltaMode===1?e.deltaY*33:e.deltaY;
  // scroll or two-finger swipe moves the canvas; pinch (ctrlKey) or Ctrl/Cmd + wheel zooms
  // vertical scroll zooms (mouse wheel, smooth-scrolling mice and trackpads alike: they cannot be told apart reliably);
  // drag moves the canvas; a sideways swipe or Shift + wheel moves it sideways
  if(e.shiftKey&&!e.ctrlKey&&!e.metaKey){ZV.x-=(e.deltaX||dy);applyZ();return}
  if(!e.ctrlKey&&!e.metaKey&&Math.abs(e.deltaX)>Math.abs(dy)){ZV.x-=(e.deltaMode===1?e.deltaX*33:e.deltaX);applyZ();return}
  const r=cv.getBoundingClientRect(),mx=e.clientX-r.left,my=e.clientY-r.top,k2=Math.min(2,Math.max(.3,ZV.k*Math.exp(-Math.max(-120,Math.min(120,dy))*(e.ctrlKey?.01:.0018))));ZV.x=mx-(mx-ZV.x)*k2/ZV.k;ZV.y=my-(my-ZV.y)*k2/ZV.k;ZV.k=k2;applyZ()},{passive:false});
 const zb=f=>{const mx=cv.clientWidth/2,my=cv.clientHeight/2,k2=Math.min(1.6,Math.max(.35,ZV.k*f));ZV.x=mx-(mx-ZV.x)*k2/ZV.k;ZV.y=my-(my-ZV.y)*k2/ZV.k;ZV.k=k2;applyZ()};
 document.getElementById('zi').onclick=()=>zb(1.15);document.getElementById('zo').onclick=()=>zb(1/1.15);document.getElementById('zr').onclick=fitZ;{const zf=document.getElementById('zf'),box=document.getElementById('ivbody');
  // the reasoning fills the app area (a fixed overlay works inside the platform frame, where the browser's full screen may be blocked)
  const setMax=on=>{if(!box)return;box.classList.toggle('pc-max',on);zf.textContent=on?'⇲':'⇱';zf.setAttribute('aria-label',on?'Leave full screen':'Full screen');zf.title=on?'Leave full screen (Esc)':'Full screen (Esc to leave)';setTimeout(()=>{window.__pcUser=false;fitZ()},60)};
  // real full screen (the whole monitor) when the platform frame allows it; otherwise the canvas covers the app area
  zf.onclick=async()=>{const on=!box.classList.contains('pc-max');setMax(on);
    try{if(on&&box.requestFullscreen&&!document.fullscreenElement)await box.requestFullscreen({navigationUI:'hide'});else if(!on&&document.fullscreenElement)await document.exitFullscreen()}catch(e){/* blocked by the frame: the app-area mode stays */}};
  if(!window.__pcFsSync){window.__pcFsSync=true;document.addEventListener('fullscreenchange',()=>{const b=document.getElementById('ivbody');if(!document.fullscreenElement&&b&&b.classList.contains('pc-max')){b.classList.remove('pc-max');const z=document.getElementById('zf');if(z){z.textContent='⇱';z.setAttribute('aria-label','Full screen')}setTimeout(fitZ,60)}})}
  if(!window.__pcMaxKey){window.__pcMaxKey=true;document.addEventListener('keydown',e=>{const b=document.getElementById('ivbody');if(e.key==='Escape'&&b&&b.classList.contains('pc-max')){b.classList.remove('pc-max');const z=document.getElementById('zf');if(z){z.textContent='⇱';z.setAttribute('aria-label','Full screen')}setTimeout(fitZ,60)}})}}document.getElementById('zl').onclick=()=>{TREE_LAYOUT=TREE_LAYOUT==='lanes'?'tree':'lanes';try{localStorage.setItem('pc-layout',TREE_LAYOUT)}catch(e){}page()};
 {const B=document.querySelector('.ibody'),setC=c=>{B.classList.toggle('collapsed',c);try{localStorage.setItem('pc-panel-collapsed',c?'1':'')}catch(e){}setTimeout(fitZ,280)};
  try{const pref=localStorage.getItem('pc-panel-collapsed');if(pref)B.classList.add('collapsed');else if(pref===null&&TREE_LAYOUT==='lanes'&&document.getElementById('icanvas').clientWidth<900)B.classList.add('collapsed')}catch(e){}
  document.getElementById('icollapse').onclick=()=>setC(true);document.getElementById('iexpand').onclick=()=>setC(false)}
 document.querySelectorAll('#ilegend input').forEach(i=>i.onchange=()=>{const off=new Set([...document.querySelectorAll('#ilegend input')].filter(x=>!x.checked).map(x=>x.dataset.f));document.querySelectorAll('.r-col').forEach(c=>{const h=HY.find(x=>x.id===c.dataset.h);c.classList.toggle('hidden',off.has(h?.status))});drawEdges();const v=document.getElementById('ivp');v.classList.add('anim');fitZ();setTimeout(()=>v.classList.remove('anim'),320)});
 document.querySelectorAll('#rtree .dep').forEach(d=>d.addEventListener('click',e=>{e.stopPropagation();focusNode(d.dataset.jump)}));
 requestAnimationFrame(()=>{fitZ();drawEdges()})}
function problemName(){if(A.problem_name)return A.problem_name;const c0=A.claims.find(c=>c.type==='observation');const r=c0?.verification?.sample?.[0]||{};return r['event.name']||'problem'}
function typeName(t){return{observation:'Observation',cause:'Cause',mechanism:'Mechanism',refutation:'Refutation',counterfactual:'Counterfactual',remediation:'Remediation'}[t]||t}
/* ---------- hand-off to Dynatrace Assist: the verified analysis as context; Assist continues from there ---------- */
function assistHandoff(){
 const sup=chain.filter(proven).map(c=>({claim:c.title,measured:c.verification?.criterion_eval?.detail||'',query:c.evidence_dql}));
 const con=chain.filter(c=>!proven(c)).map(c=>({claim:c.title,platform:SUP(c)[0],measured:c.verification?.criterion_eval?.detail||'',query:c.evidence_dql}));
 const ctx={source:'Hypothesis Proof · SRE Agent investigation, evidence re-run by the platform',problem:A.problem,problem_name:problemName(),
  selected_root_cause:SEL?{hypothesis:SEL.title,why:A.selected_root_cause?.why||''}:null,root_cause_text:A.root_cause||'',agent_confidence:A.confidence??null,
  evidence_confirmed_by_data:`${provenN} of ${chain.length}`,
  confirmed_evidence:sup,evidence_not_confirmed_automatically:con,
  hypotheses:HY.map(h=>({title:h.title,status:(HYP[h.status]||[h.status])[0],why:h.why})),remediation:FIX.map(a=>({action:a.action,kind:a.kind,risk:a.risk,evidence:a.evidence,check:a.verify?.dql,warnings:a.warn})),context_signals:(A.context_signals||A.davis_facts||[]).map(f=>({source:f.source,signal:f.signal,kind:f.kind,category:f.category,onset:f.onset,before:f.before,peak:f.peak,count:f.count}))};
 const open=chain.filter(c=>!proven(c)).slice(0,3).map(c=>c.title);
 const prompt=`Continue the root-cause investigation of ${A.problem} (${problemName()}). The SRE Agent identified "${SEL?.title||'no cause'}" as the root cause; the platform confirmed ${provenN} of ${chain.length} pieces of evidence from data.${open.length?` Not yet confirmed automatically: ${open.join('; ')}.`:''} What else can I check to strengthen this analysis?`;
 return [prompt.slice(0,1500),ctx]}
/* ---------- RCA readiness: what to collect or configure so this problem can be proven ---------- */
const RSTATE={ok:['Ready','good'],fixable:['Fix available','warn'],missing:['Missing','bad'],partial:['Partial','warn'],info:['Note','neutral']};
let READY=null,READY_ERR=null;
// with nothing to show, readiness is plain text (the reason on hover), not a link to an empty panel
const plainReady=(html,tip)=>{const l=document.getElementById('readyLnk');if(!l)return;const sp=document.createElement('span');sp.id='readyLnk';sp.innerHTML=html;if(tip)sp.title=tip;l.replaceWith(sp)};
async function loadReadiness(){const l=document.getElementById('readyLnk');if(typeof api==='undefined'||!api.readiness){plainReady('<span class="muted">not available</span>');return}
 try{READY=await api.readiness(A)}catch(e){READY_ERR=String(e?.message||e)}
 const n=READY?.items?.filter(i=>['fixable','missing','partial'].includes(i.status)).length??0;const fx=READY?.items?.filter(i=>i.status==='fixable').length??0;
 if(READY_ERR){plainReady(st('Check failed','neutral'),READY_ERR);return}
 if(READY?.error&&!READY.items.length){plainReady('<span class="muted">Not available</span>',String(READY.error));return}
 if(l)l.innerHTML=n?st(`${n} to address${fx?` · ${fx} one-click`:''}`,'warn'):st('Ready','good');
 if(document.getElementById('dbody')?.dataset.view==='READY')open('READY',false)}
function readyItem(i,ix){const [w,k]=RSTATE[i.status]||[i.status,'neutral'];const f=i.fix;
 const diff=f?.diff?.length?`<div class="rules">${f.diff.map(d=>`<div><span class="mono">${esc(d.field)}</span><span class="num">${esc(d.from)} → <b>${esc(d.to)}</b></span></div>`).join('')}</div>`:'';
 const fixHtml=!f?'':f.kind==='auto'?`<div class="rfix"><div><b>One-click fix.</b> ${esc(f.summary)}</div>${diff}<div class="muted">${esc(f.note||'')}</div>
   <div class="rfix__act"><button class="btn btn--primary" data-validate="${ix}">Validate</button><button class="btn" data-apply="${ix}" disabled>Apply to environment</button><button class="btn" data-copy="${ix}">Copy dtctl command</button></div><div class="rfix__msg muted" id="rmsg${ix}"></div></div>`
  :`<div class="rfix"><div><b>What to do.</b></div><ol class="rsteps">${f.steps.map(x=>`<li>${esc(x)}</li>`).join('')}</ol></div>`;
 return `<div class="ritem"><div class="ritem__hd">${st(w,k)}<span class="ritem__t">${esc(i.title)}</span></div><div class="why">${esc(i.detail)}</div>${i.status==='ok'?'':`<div class="muted">Why it matters: ${esc(i.why)}</div>`}${fixHtml}</div>`}
function readyPanel(b,close){
 if(READY&&READY.error&&!READY.items.length){b.innerHTML=`<div class="dhead"><div><div class="idl">rca readiness · ${esc(READY.problem)}</div><h2>Nothing to check for this run</h2></div>${close}</div><p class="muted">${esc(READY.error)}. Readiness reads the Davis problem record, so it works for problems from the last 30 days in this environment.</p>`;return}
 if(READY_ERR){b.innerHTML=`<div class="dhead"><div><div class="idl">rca readiness</div><h2>Readiness check failed</h2></div>${close}</div><p class="muted">${esc(READY_ERR)}</p>`;return}
 if(!READY){b.innerHTML=`<div class="dhead"><div><div class="idl">rca readiness</div><h2>Checking this environment…</h2></div>${close}</div>`;return}
 const areas=[...new Set(READY.items.map(i=>i.area))];const todo=READY.items.filter(i=>i.status!=='ok');
 b.innerHTML=`<div class="dhead"><div><div class="idl">rca readiness · ${esc(READY.problem)}</div><h2>What this environment needs to prove this problem</h2></div>${close}</div>
 <p class="muted">${todo.length?`${todo.length} of ${READY.items.length} checks need attention.`:'Every check passed.'} One-click fixes change a setting only after you validate and apply them; nothing changes on its own.</p>
 ${areas.map(a=>`<div class="sec">${esc(a)}</div>${READY.items.map((i,ix)=>i.area===a?readyItem(i,ix):'').join('')}`).join('')}
 <p class="muted" style="margin-top:8px">Checked ${esc(fmtT(READY.checkedAt))} · read-only queries and settings.</p>`;
 const msg=(ix,t,k)=>{const m=document.getElementById('rmsg'+ix);if(m)m.innerHTML=k?st(t,k):esc(t)};
 b.querySelectorAll('[data-validate]').forEach(x=>x.onclick=async()=>{const ix=+x.dataset.validate;msg(ix,'Validating with the settings API…');
  try{const r=await api.validateFix(READY.items[ix].fix);if(r.ok){msg(ix,'Valid: the platform accepts this change','good');b.querySelector(`[data-apply="${ix}"]`).disabled=false}else msg(ix,`Rejected: ${r.error}`,'bad')}catch(e){msg(ix,`Rejected: ${e?.message||e}`,'bad')}});
 b.querySelectorAll('[data-apply]').forEach(x=>x.onclick=async()=>{const ix=+x.dataset.apply;if(x.dataset.confirm!=='1'){x.dataset.confirm='1';x.textContent='Confirm: apply now';msg(ix,'This writes the setting shown above to the environment.');return}
  x.disabled=true;msg(ix,'Applying…');try{const r=await api.applyFix(READY.items[ix].fix);if(r.ok){msg(ix,`Applied · object ${r.objectId||''}`,'good');READY.items[ix].status='ok';READY.items[ix].detail='Applied from this screen just now.';READY.items[ix].fix=null;loadReadinessCount()}else{msg(ix,`Failed: ${r.error}`,'bad');x.disabled=false}}catch(e){msg(ix,`Failed: ${e?.message||e}`,'bad');x.disabled=false}});
 b.querySelectorAll('[data-copy]').forEach(x=>x.onclick=()=>{const ix=+x.dataset.copy;navigator.clipboard?.writeText(api.dtctlCommand(READY.items[ix].fix));x.textContent='Copied'})}
function loadReadinessCount(){const l=document.getElementById('readyLnk');if(!l||!READY)return;const n=READY.items.filter(i=>['fixable','missing','partial'].includes(i.status)).length,fx=READY.items.filter(i=>i.status==='fixable').length;l.innerHTML=n?st(`${n} to address${fx?` · ${fx} one-click`:''}`,'warn'):st('Ready','good')}
/* ---------- painel de detalhes ---------- */
function open(id,push=true){
 const L=document.getElementById('layout'),b=document.getElementById('dbody');L.classList.add('open');
 if(push){qs.set('sel',id);api.replace(qs.toString())}
 document.querySelectorAll('.rnode,.hrow').forEach(e=>e.classList.toggle('sel',e.dataset.ref===id));
 const close=`<button class="icobtn" id="dclose" aria-label="Close">✕</button>`;
 b.dataset.view=id;
 if(id==='READY'){readyPanel(b,close);bindClose();return}
 if(id==='NOTES'){b.innerHTML=`<div class="dhead"><div><div class="idl">${GAPS.length} notes</div><h2>What the platform could not confirm on its own</h2></div>${close}</div>`+(GAPS.length?GAPS.map(g=>`<button class="gaprow" data-gref="${esc(g.ref)}">${st(g.word,g.sev)}<span>${esc(g.title)}</span><span class="muted">${esc(g.meta)}</span></button>`).join(''):'<p class="muted">No open points.</p>');
  b.querySelectorAll('[data-gref]').forEach(e=>e.onclick=()=>{const n=document.querySelector(`#rtree [data-node="${e.dataset.gref}"]`);if(n)focusNode(e.dataset.gref);else open(e.dataset.gref)});bindClose();return}
 if(id==='READ'){b.innerHTML=`<div class="dhead"><div><div class="idl">original answer</div><h2>SRE Agent narrative</h2></div>${close}</div><div class="quote" style="white-space:pre-line">${esc((A.narrative||'').replace(/\*\*/g,'').replace(/^#+\s*/gm,'').replace(/^-{3,}$/gm,'').trim())}</div>`;bindClose();return}
 if(id==='VERD'){b.innerHTML=`<div class="dhead"><div><div class="idl">verdict</div><h2>${esc(A.verdict)}</h2></div>${close}</div>
  <dl class="kv"><dt>Root cause</dt><dd>${esc(A.root_cause)}</dd><dt>Confidence</dt><dd class="num">${A.confidence!=null?Math.round(A.confidence*100)+'%':'—'} <span class="src src--agent">generative AI</span></dd><dt>Proof</dt><dd>${st(proofState[0],proofState[1])} <span class="num">${provenN}/${chain.length}</span> <span class="src src--platform">platform</span></dd></dl>
  <div class="sec">Path links</div><div class="rules">${chain.map(c=>{const [w,k]=proven(c)?['Proven','good']:['Does not hold','bad'];return `<div><span>${esc(c.title)}</span>${st(w,k)}</div>`}).join('')}</div>
  <div class="sec">Ruled-out or open hypotheses</div><div class="rules">${HY.filter(h=>h.status!=='confirmed').map(h=>`<div><span>${esc(h.title)}</span>${st(...HYP[h.status])}</div>`).join('')||'<span class="empty">none</span>'}</div>`;bindClose();return}
 const h=HY.find(x=>x.id===id);
 if(h){b.innerHTML=`<div class="dhead"><div><div class="idl">hypothesis · id ${h.id}</div><h2>${esc(h.title)}</h2></div>${close}</div>
  <dl class="kv"><dt>Decision</dt><dd>${st(...HYP[h.status])} <span class="src src--agent">generative AI</span></dd></dl>
  <div class="quote">${esc(h.why)}</div>
  ${h.retested?`<div class="sec">Repair</div><p class="muted">The agent's first conclusion was "${esc((HYP[h.retested.prev_status]||[h.retested.prev_status])[0].toLowerCase())}", but the platform could not validate the evidence. The hypothesis went back to the agent with these reasons and was tested again${h.retested.done?'':' (the re-test returned nothing; the first conclusion stands)'}:</p><pre>${esc(h.retested.feedback)}</pre>`:''}
  <div class="sec">How the agent tested it</div>${(A.steps||[]).filter(s=>s.hypothesis===h.id).map(s=>`<dl class="kv"><dt>Step <span class="num">${s.n}</span></dt><dd>${esc(s.action)}<div class="muted" style="margin-top:3px">${esc(s.outcome)}</div></dd></dl>`).join('')}
  <div class="sec">Platform proof</div><div class="rules">${(h.claim_ids||[]).filter(i=>C[i]).map(i=>`<div><button class="tchip" data-ref2="${i}">${esc(C[i].title)}</button>${st(...SUP(C[i]))}</div>`).join('')}</div>`;
  b.querySelectorAll('[data-ref2]').forEach(e=>e.onclick=()=>open(e.dataset.ref2));bindClose();return}
 const c=C[id];if(!c){bindClose();return}
 const v=c.verification||{},e=v.criterion_eval||{result:'NOT_EVALUABLE'},s=seriesOf(c),k=c.criterion;
 const bands=k?.kind==='ratio'?[{from:k.before?.from,to:k.before?.to,fill:'color-mix(in srgb,var(--neutral-fill) 18%,transparent)',label:'before'},{from:k.after?.from,to:k.after?.to,fill:'color-mix(in srgb,var(--accent) 16%,transparent)',label:'after'}]:[];
 const sample=(!s&&v.sample?.length)?`<div class="rules">${v.sample.slice(0,3).map(r=>`<pre>${esc(Object.entries(r).filter(([,x])=>!Array.isArray(x)).slice(0,4).map(([k2,x])=>k2+': '+String(x).slice(0,90)).join('\n'))}</pre>`).join('')}<span class="muted">sample: ${Math.min(3,v.sample.length)} of <span class="num">${v.rows}</span> records</span></div>`:'';
 b.innerHTML=`<div class="dhead"><div><div class="idl">step ${step(c.id)?.n??'—'} · ${esc(hname(c.hypothesis)||'')} · id ${c.id}</div><h2>${esc(c.title)}</h2></div>${close}</div>
 <div class="quote">${esc(c.statement)}</div>
 <dl class="kv"><dt>Type</dt><dd>${typeName(c.type)}</dd><dt>Verdict</dt><dd>${esc({confirmed:'Confirmed',refuted:'Refuted',inconclusive:'Inconclusive'}[c.verdict]||c.verdict)}${c.confidence!=null?` · <span class="num">${Math.round(c.confidence*100)}%</span>`:''} <span class="src src--agent">generative AI</span></dd>
 <dt>Proof</dt><dd>${st(...SUP(c))} <span class="src src--platform">platform</span></dd><dt>Source</dt><dd>${esc(c.evidence_source||'—')}</dd><dt>Window</dt><dd class="num">${fmtT(c.timeframe?.from)} → ${fmtT(c.timeframe?.to)}</dd>${c.cause_time?`<dt>Cause</dt><dd class="num">${fmtT(c.cause_time)}</dd>`:''}${c.effect_onset?`<dt>Effect</dt><dd class="num">${fmtT(c.effect_onset)}</dd>`:''}</dl>
 <div class="sec">Criterion the agent set before querying</div><div class="mono" style="color:var(--ink-2)">${esc(crit(c))}</div>
 <div class="sec">Agent query</div><pre>${hl(c.evidence_dql||'')}</pre>
 ${c.repair?`<div class="sec">First query · could not be checked</div><div class="muted" style="margin-bottom:4px">The agent rewrote the query after the first check could not be done${c.repair.original_field&&c.repair.original_field!==c.criterion?.field?` (criterion field was "${esc(c.repair.original_field)}")`:''}. The statement, window and the rest of the criterion are unchanged. ${esc(c.repair.note||'')}</div><pre>${hl(c.repair.original_dql||'')}</pre>`:''}
 <div class="cmp"><div><div class="h"><span class="src src--agent">agent saw</span></div><div class="num">${esc(c.observed?.value??'')} ${esc(c.observed?.unit??'')}</div><div class="muted" style="margin-top:4px">${esc(c.observed?.text??'')}</div></div>
  <div><div class="h"><span class="src src--platform">platform measured</span><span class="muted">criterion: ${EV[e.result][0].toLowerCase()}</span></div><div class="num">${esc(e.detail||'')}</div><div class="muted" style="margin-top:4px"><span class="num">${v.rows??0}</span> records · sha256 <span class="num">${esc(v.sha256||'—')}</span></div></div></div>
 ${s?chartSvg(s,{w:420,h:130,bands}):''}${sample}
 <div class="sec">Fixed rules</div><div class="rules">${(c.checks||[]).map(r=>`<div><span>${esc(RULE[r.rule]||r.rule)}${r.detail?` <span class="muted mono">${esc(r.detail)}</span>`:''}</span>${st(r.result==='PASS'?'OK':'Failed',r.result==='PASS'?'good':'bad')}</div>`).join('')||'<span class="empty">no applicable rule</span>'}</div>
 <div class="sec">Actions</div><div class="row" style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn--primary" id="cp">Copy query</button><button class="btn" disabled title="Available in the AppEngine app">Open in Notebooks</button></div>`;
 const nb=document.getElementById('nb');if(nb)nb.onclick=()=>api.openNotebook(c.evidence_dql||'',c.title);document.getElementById('cp').onclick=()=>{navigator.clipboard?.writeText(c.evidence_dql||'');document.getElementById('cp').textContent='Copied'};bindClose()}
// Esc, the backdrop and the X of Strato's Modal close the details (DetailModal.tsx)
function bindClose(){document.getElementById('dclose').onclick=()=>{document.getElementById('layout').classList.remove('open');qs.delete('sel');api.replace(qs.toString());document.querySelectorAll('.rnode,.hrow').forEach(e=>e.classList.remove('sel'))}}



/* ---------- árvore de raciocínio: problema → hipóteses → evidências → conclusão ---------- */
function treeCard(){
 const order={confirmed:0,inconclusive:1,refuted:2,not_tested:3};const cols=[...HY].sort((a,b)=>(b===SEL)-(a===SEL)||(MECH.has(b.id)-MECH.has(a.id))||order[a.status]-order[b.status]);
 const rootIds=A.claims.filter(c=>!HY.some(h=>(h.claim_ids||[]).includes(c.id))&&!SYM.has(c.id)).map(c=>c.id);
 const symIds=[...SYM].filter(i=>C[i]);
 const rc=C[rootIds[0]];const fill={good:'var(--good-fill)',warn:'var(--warn-fill)',bad:'var(--bad-fill)',neutral:'var(--neutral-fill)'};
 const sortS=ids=>ids.filter(i=>C[i]).sort((a,b)=>(step(a)?.n??99)-(step(b)?.n??99)||a.localeCompare(b,undefined,{numeric:true}));
 const ev=id=>{const c=C[id];const [w,k]=SUP(c);const sp=sparkSvg(c).replace('class="spark"','class="spark spark--sm"');const f=fails(c).length||GAPS.some(g=>g.ref===id);
  return `<button class="rnode rnode--ev" data-ref="${id}" data-step="${step(id)?.n??''}" data-node="${id}"><span class="id"><span>Step ${step(id)?.n??'—'} · ${esc(typeName(c.type).toLowerCase())}</span>${f?'<span style="color:var(--warn)">▲ attention</span>':''}</span><span class="t">${esc(c.title)}</span>${sp}${st(w,k)}${(c.depends_on||[]).filter(d=>C[d]&&C[d].hypothesis!==c.hypothesis&&HY.some(h=>h.id===C[d].hypothesis)).map(d=>`<span class="dep" data-jump="${d}">↳ depends on: ${esc(short(cname(d),40))}</span>`).join('')}</button>`};
 const symSeries=[...symIds,...A.claims.filter(c=>c.type==='observation').map(c=>c.id)].map(i=>({c:C[i],s:seriesOf(C[i])})).filter(x=>x.s).sort((a,b)=>(b.s.t1-b.s.t0)-(a.s.t1-a.s.t0))[0];
 if(TREE_LAYOUT==='lanes'){const N=cols.length;
  const conc=`<button class="rnode rnode--conc" data-ref="VERD" data-node="CONC"><span class="id"><span>Agent confidence ${A.confidence!=null?Math.round(A.confidence*100)+'%':'—'}</span></span><span class="t">${esc(A.root_cause||'No cause selected')}</span>${SEL?`<span class="w"><b>${esc(SEL.title)}</b>${MECH.size?` · mechanism: ${[...MECH].map(id=>esc(hname(id))).join(', ')}`:''}</span>`:''}${st(proofState[0],proofState[1])}</button>`;
  const key=new Set(chain.map(c=>c.id));
  return `<div class="rtree rtree--lanes" id="rtree"><svg class="edges" id="edges"></svg>
  <div class="steprail" id="steprail" hidden>${(A.steps||[]).map(s=>`<button class="stepbtn" data-s="${s.n}"><b>${s.n}</b></button>`).join('')}</div>
  <div class="lg">
   <div class="lg__h" style="grid-column:1">Problem</div><div class="lg__h" style="grid-column:2">Hypotheses <span class="num">${N}</span></div><div class="lg__h" style="grid-column:3">What the agent checked <span class="num">${(A.steps||[]).length} steps</span></div><div class="lg__h" style="grid-column:4">Conclusion</div>
   <div class="lg__prob" style="grid-row:2/span ${N}"><button class="rnode rnode--root" data-ref="${rc?rc.id:'READ'}" data-node="ROOT"><span class="id"><span>${esc(A.problem)} · symptom</span></span><span class="t">${esc(problemName())}</span>${symSeries?chartSvg(symSeries.s,{w:520,h:110}):''}</button>
    ${symIds.length?`<div class="lg__sym lg__sym--folded" data-node="SYM"><button class="r-fold lg__symbtn" data-sym="1">Symptoms observed (${symIds.length}) ▸</button>${sortS(symIds).map(ev).join('')}</div>`:''}</div>
   ${cols.map((h,i)=>{const [w,k]=HYP[h.status]||[h.status,'neutral'];const isSel=h===SEL,isMech=MECH.has(h.id);const nEv=(h.claim_ids||[]).filter(x=>C[x]).length;const fold=!isSel&&nEv>0&&(isMech||['refuted','not_tested'].includes(h.status));
    const ids=sortS(h.claim_ids||[]);const rk=x=>({cause:0,mechanism:1,counterfactual:2,observation:3}[C[x].type]??4);
    let keyIds=ids.filter(x=>key.has(x));if(!keyIds.length)keyIds=ids.slice(0,2);keyIds=[...keyIds].sort((a,b)=>rk(a)-rk(b)).slice(0,3);keyIds=ids.filter(x=>keyIds.includes(x));const more=fold?0:ids.length-keyIds.length;
    return `<div class="r-col ${isSel?'r-col--sel':''} ${isMech?'r-col--mech':''} ${fold?'r-col--folded':''} ${more>0?'r-col--brief':''}" data-h="${h.id}">
     <button class="rnode rnode--hyp lg__hyp ${isSel?'rnode--sel':''}" style="grid-row:${i+2};--sc:${fill[k]}" data-ref="${h.id}" data-node="${h.id}"><span class="id"><span>${isSel?'<b style="color:var(--accent)">Selected root cause</b>':isMech?'<b>Mechanism</b>':'Hypothesis'}</span></span><span class="t">${esc(h.title)}</span></button>
     <div class="r-lane lg__ev" style="grid-row:${i+2}" data-node="EV_${h.id}">${ids.map(x=>ev(x).replace('class="rnode rnode--ev"',`class="rnode rnode--ev ${keyIds.includes(x)?'lg__key':''}"`)).join('')}${more>0?`<button class="r-fold" data-more="${h.id}">+${more} more ▸</button>`:''}${fold&&isMech?`<button class="r-fold" data-fold="${h.id}">${nEv} step${nEv>1?'s':''} ▸</button>`:''}<button class="rnode rnode--cap ${h.status==='confirmed'?'kept':''}" style="--sc:${fill[k]}" data-ref="${h.id}" data-node="cap_${h.id}" title="${esc(h.why)}">${st(w,k)}<span class="w">${esc(short(h.why,140))}</span></button>${fold&&!isMech?`<button class="r-fold" data-fold="${h.id}">${nEv} step${nEv>1?'s':''} ▸</button>`:''}</div></div>`}).join('')}
   <div class="lg__conc" style="grid-row:2/span ${N}">${conc}</div>
  </div></div>`}
 const html=`<div class="rtree" id="rtree"><svg class="edges" id="edges"></svg>
  <div class="steprail" id="steprail" hidden>${(A.steps||[]).map(s=>`<button class="stepbtn" data-s="${s.n}"><b>${s.n}</b></button>`).join('')}</div>
   <div class="r-head"><div class="r-top"><button class="rnode rnode--root" data-ref="${rc?rc.id:'READ'}" data-node="ROOT"><span class="id"><span>${esc(A.problem)} · symptom${symSeries?` · series the agent queried`:''}</span></span><span class="t">${esc(problemName())}</span>${symSeries?chartSvg(symSeries.s,{w:520,h:120}):`<span class="w">${esc(rc?.observed?.text||rc?.statement||'')}</span>`}</button></div>
   <div class="r-mid"><button class="r-pill" data-ref="READ" data-node="INIT">${st('Initial investigation','good')}<span class="num muted">${(A.steps||[]).length} steps</span></button></div>
   <div class="r-mid"><span class="r-pill r-pill--q" data-node="HYPI">Hypothesis investigation · <span class="num">${cols.length}</span> hypotheses${SEL?` · selected: <b>${esc(SEL.title)}</b>`:''}</span></div>
   ${symIds.length?`<div class="r-sym" data-node="SYM"><span class="lbl">Symptoms the agent observed</span><div class="r-symrow">${sortS(symIds).map(ev).join('')}</div></div>`:''}</div>
   <div class="r-cols" style="grid-template-columns:repeat(${cols.length},minmax(0,1fr))">${cols.map(h=>{const [w,k]=HYP[h.status]||[h.status,'neutral'];const firstStep=sortS(h.claim_ids||[]).map(i=>step(i)?.n)[0];const isSel=h===SEL;
    const nEv=(h.claim_ids||[]).filter(i=>C[i]).length;const fold=!isSel&&!MECH.has(h.id)&&['refuted','not_tested'].includes(h.status)&&nEv>0;
    return `<div class="r-col ${isSel?'r-col--sel':''} ${fold?'r-col--folded':''}" data-h="${h.id}">${isSel?'<span class="selbadge">Root cause selected by the agent</span>':MECH.has(h.id)?'<span class="selbadge selbadge--mech">Mechanism of the selected cause</span>':''}<button class="rnode rnode--hyp ${isSel?'rnode--sel':''}" style="--sc:${fill[k]}" data-ref="${h.id}" data-node="${h.id}" data-first="${firstStep??''}"><span class="id"><span>Hypothesis${isSel?' · selected':MECH.has(h.id)?' · mechanism':''}</span></span><span class="t">${esc(h.title)}</span>${h.retested?`<span class="w" style="color:var(--warn)">Re-tested: the first conclusion (${esc((HYP[h.retested.prev_status]||[h.retested.prev_status])[0].toLowerCase())}) had no valid evidence</span>`:''}</button>
     <div class="r-lane">${sortS(h.claim_ids||[]).map(ev).join('')}
     <button class="rnode rnode--cap ${h.status==='confirmed'?'kept':''}" style="--sc:${fill[k]}" data-ref="${h.id}" data-node="cap_${h.id}" title="${esc(h.why)}">${st(w,k)}<span class="w">${esc(short(h.why,140))}</span></button>${fold?`<button class="r-fold" data-fold="${h.id}">${nEv} step${nEv>1?'s':''} ▸</button>`:''}</div></div>`}).join('')}</div>
   <div class="r-bottom"><button class="rnode rnode--conc" data-ref="VERD" data-node="CONC"><span class="id"><span>Investigation conclusion · agent confidence ${A.confidence!=null?Math.round(A.confidence*100)+'%':'—'}</span></span><span class="t">${esc(A.root_cause)}</span>
     ${SEL?`<span class="w"><b>${esc(SEL.title)}</b> · ${esc(A.selected_root_cause.why||'')}</span>`:''}
     ${SEL&&A.selected_root_cause.why_not?`<span class="whynot">${Object.entries(A.selected_root_cause.why_not).map(([hid,why])=>`<span><b>${esc(hname(hid))}:</b> ${esc(why)}</span>`).join('')}</span>`:''}
     <span class="chainrow"><span class="lbl muted" style="font-size:var(--fs-small)">Path:</span>${chain.map((c,i)=>`${i?'<span class="arr">→</span>':''}<span class="c" title="${esc(c.title)}">${markInline(SUP(c)[1])}${esc(short(c.title,24))}</span>`).join('')}</span>${st(proofState[0],proofState[1])}</button></div>
  </div>`;
 return html}
function markInline(k){const f={good:'var(--good-fill)',warn:'var(--warn-fill)',bad:'var(--bad-fill)',neutral:'var(--neutral-fill)'}[k];return `<svg width="10" height="10" viewBox="0 0 20 20" aria-hidden="true">${mark(k,10,10,7).replace(/var\(--[a-z-]+\)/,f)}</svg>`}
function drawEdges(){const tree=document.getElementById('rtree'),svg=document.getElementById('edges');if(!tree||!svg)return;const R=tree.getBoundingClientRect();const K=(typeof ZV!=='undefined'?ZV.k:1)||1;
 const box=sel=>{const e=tree.querySelector(`[data-node="${sel}"]`);if(!e||e.closest('.hidden')||!e.offsetParent)return null;const b=e.getBoundingClientRect();return {x:(b.left-R.left+b.width/2)/K,top:(b.top-R.top)/K,bot:(b.bottom-R.top)/K,l:(b.left-R.left)/K,r:(b.right-R.left)/K,mid:(b.top-R.top+b.height/2)/K,el:e}};
 const curve=(x1,y1,x2,y2)=>{const my=(y1+y2)/2;return `M${x1} ${y1}C${x1} ${my} ${x2} ${my} ${x2} ${y2}`};
 const lab=(x,y,s)=>{const w=s.length*6.4+10;return `<rect x="${x-w/2}" y="${y-8}" width="${w}" height="15" rx="7" fill="var(--panel)"/><text x="${x}" y="${y+3}" text-anchor="middle">${esc(s)}</text>`};
 let g=`<defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--border-2)"/></marker><marker id="aa" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--accent)"/></marker><marker id="ac" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--c3)"/></marker></defs>`;
 const r0=box('ROOT'),ini=box('INIT'),hyi=box('HYPI'),sym=box('SYM');
 if(!tree.classList.contains('rtree--lanes'))[[r0,ini],[ini,hyi],[hyi,sym]].forEach(([a,b])=>{if(a&&b)g+=`<line x1="${a.x}" y1="${a.bot}" x2="${b.x}" y2="${b.top-2}" stroke="var(--border-2)" stroke-width="1.5" marker-end="url(#ah)"/>`});
 const root0=null;const root=sym?{x:sym.x,bot:sym.bot}:(hyi||r0);
 if(root0&&sym)g+=`<line x1="${root0.x}" y1="${root0.bot}" x2="${sym.x}" y2="${sym.top-2}" stroke="var(--border-2)" stroke-width="1.5" marker-end="url(#ah)"/>`;
 const LN=tree.classList.contains('rtree--lanes');const isKept=id=>SEL?(id===SEL.id||MECH.has(id)):HY.find(x=>x.id===id)?.status==='confirmed';
 if(LN){const P=r0,cn=box('CONC');const ln=(k)=>k?'stroke="var(--accent)" stroke-width="2"':'stroke="var(--border-2)" stroke-width="1.5"';
  const cells=[...tree.querySelectorAll('.lg__ev')].map(e=>box(e.dataset.node)).filter(Boolean);const evR=cells.length?Math.max(...cells.map(c=>c.r)):0;
  tree.querySelectorAll('.rnode--hyp').forEach(h=>{const b=box(h.dataset.node);if(!b)return;const id=h.dataset.node,k=isKept(id);const y=b.top+Math.min(22,(b.bot-b.top)/2);
   // trunk beside the problem, then each branch arrives horizontally at its hypothesis (no steep curve, the arrowhead points at the card)
   if(P){const tx=Math.min(P.r+16,(P.r+b.l)/2),dv=y-P.mid,dir=dv<0?-1:1,r=Math.min(8,Math.abs(dv)/2);
    const d=Math.abs(dv)<2?`M${P.r} ${P.mid}H${b.l-2}`:`M${P.r} ${P.mid}H${tx-r}Q${tx} ${P.mid} ${tx} ${P.mid+dir*r}V${y-dir*r}Q${tx} ${y} ${tx+r} ${y}H${b.l-2}`;
    g+=`<path d="${d}" fill="none" ${ln(k)} marker-end="url(#${k?'aa':'ah'})"/>`}
   const c=box('EV_'+id);if(c)g+=`<line x1="${b.r}" y1="${y}" x2="${c.l+4}" y2="${y}" ${ln(k)} ${k?'':'stroke-dasharray="3 4"'}/>`;
   if(k&&cn){const cp=box('cap_'+id);if(cp){
     // right-angle route with rounded corners into the conclusion: the last segment is horizontal and ends on the card, so the arrowhead touches it
     const ty=cn.top+24,x1=Math.max(cp.r+12,Math.min(evR+14,cn.l-28)),r=Math.min(10,Math.abs(ty-cp.mid)/2),dir=ty<cp.mid?-1:1;
     const d=Math.abs(ty-cp.mid)<2?`M${cp.r} ${cp.mid}H${cn.l-2}`:`M${cp.r} ${cp.mid}H${x1-r}Q${x1} ${cp.mid} ${x1} ${cp.mid+dir*r}V${ty-dir*r}Q${x1} ${ty} ${x1+r} ${ty}H${cn.l-2}`;
     g+=`<path d="${d}" fill="none" ${ln(true)} marker-end="url(#aa)"/>`}}});
  svg.setAttribute('viewBox',`0 0 ${R.width/K} ${R.height/K}`);svg.innerHTML=g;return}
 tree.querySelectorAll('.rnode--hyp').forEach(h=>{const b=box(h.dataset.node);if(!root||!b)return;const kept=SEL?(h.dataset.node===SEL.id||MECH.has(h.dataset.node)):HY.find(x=>x.id===h.dataset.node)?.status==='confirmed';
  g+=`<path d="${curve(root.x,root.bot,b.x,b.top-2)}" fill="none" stroke="${kept?'var(--accent)':'var(--border-2)'}" stroke-width="${kept?2:1.5}" marker-end="url(#${kept?'aa':'ah'})"/>`;
  if(h.dataset.first)g+=lab(b.x,b.top-22,'step '+h.dataset.first)});
 tree.querySelectorAll('.r-col').forEach(col=>{const nodes=[...col.querySelectorAll('.rnode')].map(e=>box(e.dataset.node));const kept=SEL?(col.dataset.h===SEL.id||MECH.has(col.dataset.h)):HY.find(x=>x.id===col.dataset.h)?.status==='confirmed';
  for(let i=0;i<nodes.length-1;i++){const a=nodes[i],b=nodes[i+1];if(!a||!b)continue;g+=`<line x1="${a.x}" y1="${a.bot}" x2="${b.x}" y2="${b.top-2}" stroke="${kept?'var(--accent)':'var(--border-2)'}" stroke-width="${kept?2:1.5}" ${kept?'':'stroke-dasharray="3 4"'}/>`}});
 const conc=box('CONC');
 kept.forEach(h=>{const c=box('cap_'+h.id);if(!c||!conc)return;g+=`<path d="${curve(c.x,c.bot,conc.x+(c.x-conc.x)*0.25,conc.top-2)}" fill="none" stroke="var(--accent)" stroke-width="2" marker-end="url(#aa)"/>`+lab((c.x+conc.x)/2,(c.bot+conc.top)/2,SEL?(h===SEL?'root cause':'mechanism'):'supports')});
 svg.setAttribute('viewBox',`0 0 ${R.width/K} ${R.height/K}`);svg.innerHTML=g}
/* Notes: a tab of its own, grouped by kind; each note can jump to its card on the canvas */
function notesSection(){if(!GAPS.length)return '<p class="muted">The platform has no notes for this run.</p>';
 const ord=['bad','warn','neutral'],groups={};GAPS.forEach((g,i)=>{(groups[g.word]=groups[g.word]||[]).push([g,i])});
 const keys=Object.keys(groups).sort((a,b)=>Math.min(...groups[a].map(([g])=>ord.indexOf(g.sev)))-Math.min(...groups[b].map(([g])=>ord.indexOf(g.sev)))||groups[b].length-groups[a].length);
 return `<div class="sp__lbl">Notes <span class="sp__det">What the platform could not confirm from data on its own. They describe the platform's re-run, not the quality of the SRE Agent's analysis.</span></div>
 ${keys.map(k=>`<div class="nt__grp"><div class="nt__gh">${esc(k)} <span class="num muted">${groups[k].length}</span></div>${groups[k].map(([g,i])=>`<div class="nt__row" data-nref="${esc(g.ref||'')}" id="nt${i}">${st(g.word,g.sev)}<div class="nt__txt"><div>${esc(g.title)}</div>${g.meta?`<div class="muted">${esc(g.meta)}</div>`:''}</div>${g.ref&&document.createElement?`<a href="#" class="lnk" data-nshow="${esc(g.ref)}">Show on canvas</a>`:''}</div>`).join('')}</div>`).join('')}`}
function wireNotes(){document.querySelectorAll('[data-nshow]').forEach(a=>a.onclick=e=>{e.preventDefault();const id=a.dataset.nshow;goTab('reasoning',()=>setTimeout(()=>focusNode(id),350))})}
function showNotesFor(ref){const rows=[...document.querySelectorAll('.nt__row')].filter(r=>r.dataset.nref===ref);if(!rows.length)return;rows[0].scrollIntoView({block:'center'});rows.forEach(r=>{r.classList.add('now');setTimeout(()=>r.classList.remove('now'),1800)})}
function focusNode(id){const n=document.querySelector(`#rtree [data-node="${id}"]`),c=document.getElementById('icanvas');if(!n||!c)return;c.scrollIntoView({block:'nearest'});const cv=c.getBoundingClientRect(),q=n.getBoundingClientRect();ZV.x+=cv.left+cv.width/2-(q.left+q.width/2);ZV.y+=cv.top+cv.height/2-(q.top+q.height/2);applyZ();n.classList.add('now');setTimeout(()=>n.classList.remove('now'),1600)}
function noteBadges(){const tree=document.getElementById('rtree');if(!tree)return;tree.querySelectorAll('.nbadge').forEach(x=>x.remove());const n={};GAPS.forEach(g=>{if(g.ref)n[g.ref]=(n[g.ref]||0)+1});
 Object.entries(n).forEach(([ref,k])=>{const el=tree.querySelector(`[data-node="${ref}"]`);if(!el)return;const bd=document.createElement('span');bd.className='nbadge';bd.title=`${k} note${k>1?'s':''} from the platform: open them`;bd.textContent=`⚑ ${k}`;
  bd.onclick=ev=>{ev.stopPropagation();goTab('notes',()=>showNotesFor(ref))};el.appendChild(bd)})}
function wireTree(){const tree=document.getElementById('rtree');if(!tree)return;drawEdges();noteBadges();
 if(!RO){RO=new ResizeObserver(()=>drawEdges());}RO.observe(tree);
 tree.querySelectorAll('.dep').forEach(d=>d.addEventListener('click',ev=>{ev.stopPropagation();const tgt=tree.querySelector(`[data-node="${d.dataset.jump}"]`);if(tgt){tgt.scrollIntoView({block:'center',behavior:'smooth'});tgt.classList.add('now');setTimeout(()=>tgt.classList.remove('now'),1600)}open(d.dataset.jump)}));
 const S=A.steps||[],box=document.getElementById('replayBox'),btn=document.getElementById('replayBtn');let timer=null;const zp=document.getElementById('zp');const playing=on=>{if(zp){zp.textContent=on?'■':'▶';zp.setAttribute('aria-label',on?'Stop the replay':'Replay the investigation')}};if(zp)zp.onclick=()=>btn.click();
 const show=(i,cumulative)=>{const s=S[i];const ids=new Set(cumulative?S.slice(0,i+1).flatMap(x=>x.claim_ids||[]):s.claim_ids||[]);const hyps=new Set(cumulative?S.slice(0,i+1).map(x=>x.hypothesis):[s.hypothesis]);
  tree.querySelectorAll('.rnode').forEach(n=>{const node=n.dataset.node;const on=node==='ROOT'||ids.has(node)||hyps.has(node)||(node.startsWith('cap_')&&cumulative&&hyps.has(node.slice(4))&&!S.slice(i+1).some(x=>x.hypothesis===node.slice(4)))||(node==='CONC'&&cumulative&&i===S.length-1);
   n.classList.toggle('dim',!on);n.classList.toggle('now',(s.claim_ids||[]).includes(node))});
  document.querySelectorAll('.stepbtn').forEach(b=>b.classList.toggle('on',+b.dataset.s===s.n));
  box.classList.add('on');box.innerHTML=`<b>Step ${s.n} of ${S.length}</b> ${esc(s.action)} <span class="muted">→ ${esc(s.outcome)}</span> ${(s.claim_ids||[]).filter(id=>C[id]).map(id=>`${id} ${st(...SUP(C[id]))}`).join(' ')}`};
 const clear=()=>{box.classList.remove('on');tree.querySelectorAll('.rnode').forEach(n=>n.classList.remove('dim','now'));document.querySelectorAll('.stepbtn').forEach(b=>b.classList.remove('on'))};
 document.querySelectorAll('.stepbtn').forEach(b=>b.onclick=()=>{if(timer){clearTimeout(timer);timer=null;btn.textContent='Replay'}const i=S.findIndex(s=>s.n===+b.dataset.s);if(b.classList.contains('on')){clear();box.textContent='Select a step or Replay to follow the investigation in the order the agent ran it.';return}show(i,false)});
 btn.onclick=()=>{if(timer){clearTimeout(timer);timer=null;btn.textContent='Replay';playing(false);clear();return}btn.textContent='Stop';playing(true);let i=0;
  const tick=()=>{if(i>=S.length){clear();box.classList.add('on');box.innerHTML=`<b>Conclusion</b> ${esc(A.verdict)} ${st(proofState[0],proofState[1])}`;btn.textContent='Replay';playing(false);timer=null;setTimeout(()=>{if(!timer)box.classList.remove('on')},6000);return}show(i,true);i++;timer=setTimeout(tick,2800)};tick()}}

/* ---------- mapa da investigação: hipóteses × passos ---------- */
const SHAPE={good:'circle',bad:'diamond',warn:'triangle',neutral:'ring'};
function mark(kind,x,y,r=8){const f={good:'var(--good-fill)',bad:'var(--bad-fill)',warn:'var(--warn-fill)',neutral:'var(--neutral-fill)'}[kind];
 if(SHAPE[kind]==='circle')return `<circle cx="${x}" cy="${y}" r="${r}" fill="${f}"/>`;
 if(SHAPE[kind]==='diamond')return `<rect x="${x-r*.75}" y="${y-r*.75}" width="${r*1.5}" height="${r*1.5}" fill="${f}" transform="rotate(45 ${x} ${y})"/>`;
 if(SHAPE[kind]==='triangle')return `<path d="M${x} ${y-r}L${x+r} ${y+r*.8}L${x-r} ${y+r*.8}Z" fill="${f}"/>`;
 return `<circle cx="${x}" cy="${y}" r="${r-1.5}" fill="none" stroke="${f}" stroke-width="2"/>`}
/* ---------- mini gráfico real no passo ---------- */
function sparkSvg(c){const s=seriesOf(c);if(!s)return'';const v=s.a.filter(x=>x!=null);if(v.length<3)return'';const lg=Math.max(...v)/Math.max(1e-9,Math.min(...v.filter(x=>x>0)))>8;const f=x=>lg?Math.log10(Math.max(x,1)):x;const lo=Math.min(...v.map(f)),hi=Math.max(...v.map(f));
 let d='';s.a.forEach((x,i)=>{if(x!=null)d+=(d?'L':'M')+(i*96/(s.a.length-1)).toFixed(1)+' '+(22-(f(x)-lo)/((hi-lo)||1)*20).toFixed(1)});return `<svg class="spark" viewBox="0 0 96 24" aria-hidden="true"><path d="${d}" fill="none" stroke="var(--c1)" stroke-width="1.5"/></svg>`}

/* ---------- Execuções (lista de investigações) ---------- */
function runsPage(){document.getElementById('layout').classList.remove('open');document.getElementById('page').classList.remove('page--shell','page--inv');
 document.getElementById('page').innerHTML=`<div class="tbar"><div><h1>Answers</h1><div class="sub">SRE Agent answers checked by the platform · <span class="num">${RUNS.length}</span></div></div></div>
 <section class="card"><div class="htable" style="grid-template-columns:150px minmax(180px,1.2fr) 150px 120px 140px">
 <div class="th">Trust</div><div class="th">Problem · root cause</div><div class="th">Proven links</div><div class="th">Hypotheses</div><div class="th">Investigated</div>
 ${RUNS.map(R=>{const z=analyze(R);const s={pv:z.provenN,n:z.chain.length,hy:z.HY.length,inc:z.GAPS.length};const [w,k]=z.proofState;
  return `<div class="hrow" role="button" tabindex="0" data-run="${esc((R.execution_id||'').slice(0,8))}"><div>${st(z.trust.word,z.trust.level)}</div><div><span class="hname">${esc(R.problem)}</span><div class="why" style="margin-top:2px">${esc(R.root_cause||R.verdict)}</div></div><div class="num">${s.pv} of ${s.n}</div><div class="num">${s.hy}${s.inc?` · ${s.inc} attention ${s.inc===1?'point':'points'}`:''}</div><div class="num muted">${esc((R.execution_id||'').slice(0,8))}<br>${esc((R.created_at||'').slice(5,16).replace('T',' '))}</div></div>`}).join('')}</div></section>`;
 document.querySelectorAll('[data-run]').forEach(e=>{const go=()=>{api.navigate('e='+encodeURIComponent(e.dataset.run))};e.onclick=go;e.onkeydown=ev=>{if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();go()}}})}
/* ---------- the question the SRE Agent was asked, rebuilt from the run's subject (the same wording the workflow sends) ---------- */
const FOCI={changes:['What changed?','What changed before these problems started, and does a change explain them?','Look for deployments, configuration and Kubernetes changes in the hours before and during the problems, and test whether a change explains them.'],
 dependencies:['Common dependency','Which dependency do these problems share, and how does the failure travel to each?','Use the service call graph and shared hosts, nodes, databases and queues to find the upstream component they share.'],
 users:['User impact','How do these problems hurt users and business flows, and which hurts the most?','Trace which user journeys and business flows are hurt and how many users, and rank the problems by harm.'],
 saturation:['Saturation','Is a resource limit or saturation behind these problems?','Check CPU, memory, limits, throttling, OOM kills, connection pools and queues on the involved entities.'],
 recurring:['Why it keeps coming back','Why do these problems keep coming back, and what would stop them?','Compare the occurrences: what they have in common and what would stop them from coming back.']};
function question(){const q=question0(),sq=(A.subject||{}).question;if(sq)return{kind:`${q.kind} · Follow-up question`,short:`${sq} (${((A.subject||{}).problems||[]).join(', ')})`,ask:[...q.ask,`Focus: a previous SRE Agent investigation of these problems left this question open: ${sq} Answer it with platform data.`]};const f=FOCI[(A.subject||{}).focus];if(!f)return q;
 return{kind:`${q.kind} · ${f[0]}`,short:`${f[1]} (${((A.subject||{}).problems||[]).join(', ')})`,ask:[...q.ask,`Focus: ${f[2]}`]}}
function question0(){const sj=A.subject||{},ids=(sj.problems||[]).map(String),n=ids.length,name=problemName();
 if(sj.kind==='joint'&&sj.mode==='situation')return{kind:'Situation analysis',short:`What is really happening across ${n} problems (${ids.join(', ')})? Which is the origin, which are effects, what to do first.`,
  ask:[`Analyze these ${n} problems as one situation, not one root cause each.`,'Say which problem is the origin, which are effects of another (cascade through calls, shared hosts or resources) and which are independent and only coincide in time.','Use the start of each problem: order matters.','Report the real impact on users and business flows, and what to do first.']};
 if(sj.kind==='joint')return{kind:'Joint investigation',short:`Are ${ids.join(', ')} related? One shared cause, one causing another, or independent.`,
  ask:[`Investigate these ${n} problems together, as one incident window from the first start to the last end.`,'The main question is whether they are related: one shared root cause, one problem causing another, the same change or saturation behind several, or independent.','Name the problems each hypothesis covers.']};
 if(sj.kind==='event')return{kind:'Event investigation',short:`What caused "${name}"? Find the root cause in the data and how to fix it.`,
  ask:['Find the root cause of this Davis event from the platform data.','Test each hypothesis with a query the platform can re-run.','Suggest how to fix it, with a check for each fix.']};
 return{kind:'Root cause analysis',short:`What is the root cause of ${A.problem}${name?` · ${name}`:''}? And how to fix it.`,
  ask:['Find the root cause of this Davis problem from the platform data.','Test each hypothesis with a query the platform can re-run; rule out what the data contradicts.',`Reassess the Dynatrace severity if the evidence says so.`,'Suggest how to fix it, with a check for each fix.']}}
/* the same content as data, for the Strato view the app renders */
function questionData(){const q=question(),sj=A.subject||{},N=sj.names||{},T=sj.starts||{},O=sj.open||{};
 const ids=(sj.problems||[]).length?sj.problems.map(String):[String(A.problem)];
 return{kind:q.kind,question:q.short,ask:q.ask,category:sj.category?String(sj.category).toLowerCase().replace(/_/g,' '):null,
  problems:ids.map(id=>({id,name:String(N[id]||(id===A.problem?problemName():'')||'—'),started:T[id]||null,open:O[id]===true?true:O[id]===false?false:null})),
  answeredAt:A.created_at||null,runId:String(A.execution_id||'').slice(0,8),checked:(A.claims||[]).filter(c=>c.verification?.criterion_eval?.result).length,total:(A.claims||[]).length}}
function questionPage(){const q=question(),sj=A.subject||{},N=sj.names||{},T=sj.starts||{},O=sj.open||{};
 const ids=(sj.problems||[]).length?sj.problems.map(String):[String(A.problem)];
 const fmt=x=>x?dt(x):'—';
 const rows=ids.map(id=>`<tr><td class="num">${esc(id)}</td><td>${esc(N[id]||(id===A.problem?problemName():'')||'—')}</td><td class="num">${esc(fmt(T[id]||(id===A.problem?A.problem_start:'')))}</td><td>${O[id]===true?'<span class="scard__open">Open</span>':O[id]===false?'<span class="muted">Closed</span>':''}</td></tr>`).join('');
 const checked=(A.claims||[]).filter(c=>c.verification?.criterion_eval?.result).length;
 return `<div class="sp qp">
  <div class="sp__lbl">${esc(q.kind)}</div>
  <p class="qp__q">${esc(q.short)}</p>
  <div class="sp__lbl">About</div>
  <table class="qp__t"><thead><tr><th>Problem</th><th>Name</th><th>Started</th><th></th></tr></thead><tbody>${rows}</tbody></table>
  ${sj.category?`<p class="muted">Davis category: ${esc(String(sj.category).toLowerCase().replace(/_/g,' '))}</p>`:''}
  <div class="sp__lbl">What the SRE Agent was asked to do</div>
  <ul class="sp__list sp__list--plain">${q.ask.map(x=>`<li><span aria-hidden="true">·</span><div><span>${esc(x)}</span></div></li>`).join('')}</ul>
  <div class="sp__lbl">Asked of</div>
  <p class="muted">Dynatrace SRE Agent · answered ${esc(fmt(A.created_at))} · run <span class="num">${esc(String(A.execution_id||'').slice(0,8))}</span>. Afterwards the platform re-ran ${checked} of the agent's ${(A.claims||[]).length} queries against the data, without AI.</p>
 </div>`}
const TABS=['question','answer','reasoning','fix','notes'];
function curTab(){const t=qs.get('tab')==='context'?'question':qs.get('tab');return TABS.includes(t)?t:qs.get('mode')==='reasoning'?'reasoning':'answer'}
function goTab(t,then){qs.delete('mode');qs.delete('sel');if(t==='answer')qs.delete('tab');else qs.set('tab',t);api.replace(qs.toString());shell();if(then)then()}
function shell(){
 if(typeof api!=='undefined'&&api.renderQuestion)api.renderQuestion(null);if(typeof api!=='undefined'&&api.renderHeader)api.renderHeader(null);if(typeof api!=='undefined'&&api.renderAnswer)api.renderAnswer(null);
 document.getElementById('layout').classList.remove('open');
 const t=curTab(),pg=document.getElementById('page');pg.classList.remove('page--inv');pg.classList.add('page--shell');
 const when=r=>dt(r.created_at);
 const same=RUNS.filter(r=>r.problem===A.problem).sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
 const nCtx=(A.context_signals||A.davis_facts||[]).length;
 const icon={good:'●',warn:'◐',bad:'○'}[trust.level]||'●';
 const rcT=String(A.root_cause||SEL?.title||'No cause selected').replace(/\s*\[(?:C\d+(?:\s*,\s*)?)+\]/g,'').replace(/\s+/g,' ').trim();
 const has=k=>typeof api!=='undefined'&&!!api[k];
 const tabs=[['question','Question'],['answer','Answer'],['reasoning','Reasoning'],['fix','How to fix',FIX.length]];if(GAPS.length)tabs.push(['notes','Notes',GAPS.length]);
 if(has('renderHeader')){pg.innerHTML='<header class="ivh ivh--strato"><div class="pc-strato" id="ivHead"></div></header><div id="ivbody"></div>';const run0=A;
  api.renderHeader(document.getElementById('ivHead'),{id:/^[SJ]-/.test(String(A.problem))?'':String(A.problem),name:problemName(),
   runs:same.length>1?same.map(r=>({value:String(r.execution_id||'').slice(0,8),label:`${when(r)} · ${analyze(r).trust.word}`})):[],selected:String(A.execution_id||'').slice(0,8),when:when(A),
   back:()=>api.navigate('view=investigations'),pick:v=>{qs.delete('p');qs.delete('sel');qs.set('e',v);api.navigate(qs.toString())},
   trust:{level:trust.level,word:trust.word,reason:trust.reason||''},title:rcT,question:question().short,
   tabs:tabs.map(([k,l,n])=>({key:k,label:l,n})),tab:t,goTab:k=>goTab(k),
   // checking fixes lives in How to fix (each fix and "Check all fixes"); the header keeps only what applies to the whole investigation
   onCheck:undefined,
   slo:has('sloImpact')?()=>api.sloImpact(A):undefined,
   onAssist:has('continueInAssist')?()=>api.continueInAssist(...assistHandoff()):undefined,
   onRerun:has('investigate')&&has('rerunReasons')?()=>api.investigate(A.subject?.kind==='event'&&A.subject.event_id?{event:A.subject.event_id,label:A.problem}:A.problem):undefined,
   rerunReasons:has('rerunReasons')?()=>Promise.resolve(api.rerunReasons(run0)):undefined,
   origin:has('origin')?()=>Promise.resolve(api.origin(run0)).then(o=>o?{kind:o.kind,label:o.label,title:o.title,from:dt(o.from),to:dt(o.to),go:()=>api.navigate(`w=${o.from}-${o.to}${o.ids&&o.ids.length?`&pick=${o.ids.join(',')}`:''}`)}:null):undefined});
 }else{
 pg.innerHTML=`<header class="ivh">
  <div class="ivh__crumb"><a href="#" data-go="view=investigations">Investigations</a><span aria-hidden="true">›</span><span>${esc(problemName())}</span></div>
  <div class="ivh__main"><span class="ivh__seal ivh__seal--${trust.level}" title="${esc(trust.reason)}"><span aria-hidden="true">${icon}</span> ${esc(trust.word)}</span>
   <h1 class="ivh__rc" title="${esc(rcT)}">${esc(rcT)}</h1>
   <div class="ivh__act">${FIX.length?'<button class="btn" id="ivCheck">Check fix</button>':''}${has('investigate')&&has('rerunReasons')?'<button class="btn" id="ivRerun" style="display:none">Investigate again</button>':''}${has('continueInAssist')?'<button class="btn" id="ivAssist">Ask Assist</button>':''}</div></div>
  <div class="ivh__from ivh__ask" id="ivFrom" hidden></div>
  <div class="ivh__ask"><span class="ivh__askl">Question</span> ${esc(question().short)} ${t!=='question'?'<a href="#" data-tab-go="question">Details ›</a>':''}</div>
  <nav class="ivh__tabs" role="tablist" aria-label="Investigation">${tabs.map(([k,l,n])=>`<button role="tab" data-tab-go="${k}" aria-selected="${k===t}">${l}${n!=null?` <span class="num muted">${n}</span>`:''}</button>`).join('')}</nav>
 </header><div id="ivbody"></div>`;
 if(typeof api!=='undefined'&&api.origin)Promise.resolve(api.origin(A)).then(o=>{const el=document.getElementById('ivFrom');if(!el||!o)return;
  const f=x=>dt(x);
  el.innerHTML=`<span class="ivh__askl">From</span> <b>${esc(o.kind)}</b>${o.label&&o.label!==o.kind?` · ${esc(o.label)}`:''}${o.title?` · ${esc(o.title)}`:''} <span class="muted num">${esc(f(o.from))} – ${esc(f(o.to))}</span> <a href="#" id="ivFromGo">On the Overview ›</a>`;el.hidden=false;
  document.getElementById('ivFromGo').onclick=e=>{e.preventDefault();api.navigate(`w=${o.from}-${o.to}${o.ids&&o.ids.length?`&pick=${o.ids.join(',')}`:''}`)}}).catch(()=>{});
 }
 if(t==='reasoning')page();
 else if(t==='fix'){document.getElementById('ivbody').innerHTML=`<div class="sp">${fixSection()||'<p class="muted">The SRE Agent suggested no fix for this run.</p>'}</div>`;wireFix()}
 else if(t==='notes'){document.getElementById('ivbody').innerHTML=`<div class="sp">${notesSection()}</div>`;wireNotes()}
 else if(t==='question'){const qb=document.getElementById('ivbody');if(typeof api!=='undefined'&&api.renderQuestion){qb.innerHTML=`<div class="pc-strato"></div><div class="sp sp--ctx">${ctxSignals()||'<p class="muted">No context signals were collected for this run.</p>'}</div>`;api.renderQuestion(qb.firstChild,questionData())}else qb.innerHTML=questionPage()+`<div class="sp sp--ctx">${ctxSignals()}</div>`}
 else simplePage();
 pg.querySelectorAll('[data-tab-go]').forEach(b=>b.onclick=e=>{e.preventDefault();goTab(b.dataset.tabGo)});
 pg.querySelectorAll('[data-go]').forEach(a=>a.onclick=e=>{e.preventDefault();if(typeof api!=='undefined'&&api.navigate)api.navigate(a.dataset.go)});
 const rs=document.getElementById('runsel');if(rs)rs.onchange=e=>{qs.delete('p');qs.delete('sel');qs.set('e',e.target.value);api.navigate(qs.toString())};
 const ck=document.getElementById('ivCheck');if(ck)ck.onclick=()=>goTab('fix',()=>document.querySelectorAll('[data-chk]').forEach(b=>b.click()));
 const rr=document.getElementById('ivRerun');if(rr){rr.onclick=()=>api.investigate(A.subject?.kind==='event'&&A.subject.event_id?{event:A.subject.event_id,label:A.problem}:A.problem);const run0=A;
  /* offered only when something new could change the answer: same data and same workflow would only repeat it */
  Promise.resolve(api.rerunReasons(A)).then(rs=>{if(run0!==A||!rs||!rs.length||!rr.isConnected)return;rr.style.display='';rr.title='New since this run: '+rs.join('; ');
   const w=document.createElement('span');w.className='ivh__why';w.textContent='New since this run: '+rs.join(' · ');rr.parentElement.appendChild(w)}).catch(()=>{})}
 const as=document.getElementById('ivAssist');if(as)as.onclick=()=>api.continueInAssist(...assistHandoff());
}
function route(){const v=qs.get('view');if(v==='runs')runsPage();else shell()}
/* ---------- ajuda e configurações (no painel de detalhes) ---------- */
function panel(html){const L=document.getElementById('layout');L.classList.add('open');document.getElementById('dbody').innerHTML=html;bindClose()}
const help=()=>panel(`<div class="dhead"><div><div class="idl">help</div><h2>How to read this screen</h2></div><button class="icobtn" id="dclose" aria-label="Close">✕</button></div>
 <div class="rules" style="gap:12px"><div style="display:block"><b>Who says what.</b> <span class="src src--agent">generative AI</span> marks text, hypotheses, criteria and queries from the SRE Agent. <span class="src src--platform">platform</span> marks what the platform measured when it re-ran the agent's query. The app writes no conclusions of its own.</div>
 <div style="display:block"><b>Evidence on re-run.</b> The platform re-runs each query the SRE Agent used and applies the agent's own criterion. ${st('Supports','good')} when the data confirms the evidence. The other states mean the platform could not confirm it automatically; the evidence remains part of the agent's analysis: ${st('Different on re-run','neutral')} the re-run measured another value, ${st('Outside platform rules','neutral')} the data matched but a fixed rule does not count it (cause time after effect, AI text in the result), ${st('Not evaluable','neutral')} the check could not be applied automatically, ${st('Wrong scope','neutral')} the query also returned other entities, ${st('Unknown metric','neutral')} the metric is not available here, ${st('No window','neutral')} the query has no fixed time window, ${st('No conclusion','warn')} left open by the agent.</div>
 <div style="display:block"><b>Proven links.</b> Confirmed claims of the kept hypotheses that the platform supports, divided by all of those claims.</div>
 <div style="display:block"><b>Choice of cause.</b> Notes on how the selected cause relates to the other hypotheses and to the timeline: its status in the list, whether it explains the symptoms, when it starts, how alternatives were ruled out. ${st('Consistent','good')} no notes · ${st('Consistent, with notes','warn')} worth a look · ${st('Notes to review','bad')} read the notes before acting.</div>
 <div style="display:block"><b>Notes.</b> What the platform could not confirm from data on its own, from fixed rules: hypotheses left open, evidence without data on re-run, query windows, timing, AI text in results, metrics not available, queries the platform could not re-run. They describe the platform's re-run, not the quality of the SRE Agent's analysis.</div>
 <div style="display:block"><b>Proof.</b> ${st('Cause proven','good')} every link supported and nothing open · ${st('Proven, with open points','warn')} links supported but something does not close · ${st('Partial proof','warn')} at least half of the links · ${st('Insufficient proof','bad')} less than half. Proven links do not make the cause right: read the agent decision too.</div></div>`);
route();

return {help, destroy(){ try{RO&&RO.disconnect()}catch(e){} host.innerHTML=''; }};
}
