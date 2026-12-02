import { hm } from "../timefmt.js";
/* Gerado por tools/port.py: mesmas regras da tela. */
// @ts-nocheck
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
const MECH=new Set(R.mechanism_hypotheses||[]);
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
 HY.filter(h=>MECH.has(h.id)).forEach(h=>{const m=tmin(R.claims.filter(c=>c.hypothesis===h.id&&c.verdict==='confirmed'));if(!isNaN(selCause)&&!isNaN(m)&&m<selCause){const f=x=>hm(x);
  GAPS.push({sev:'warn',word:'Timing',title:`"${h.title}" is linked as the mechanism; its recorded times start before the selected cause`,meta:`mechanism from ${f(m)} · selected cause from ${f(selCause)}`,ref:h.id,num:'✕',numl:'order'})}})}
if(SEL&&SEL.explains_symptoms===false)GAPS.push({sev:'bad',word:'Choice',title:`"${SEL.title}" is the selected root cause; the SRE Agent noted it does not explain all symptoms`,meta:SEL.why||'',ref:SEL.id,num:'✕',numl:'rule'});
/* regra: a causa escolhida não pode começar depois dos sintomas (horários declarados pelo agente) */
if(SEL&&R.symptoms_onset){const so=Date.parse(R.symptoms_onset),sc=tmin(R.claims.filter(c=>c.hypothesis===SEL.id&&c.verdict==='confirmed'&&c.type!=='refutation'&&c.cause_time).map(c=>({cause_time:c.cause_time})));
 if(!isNaN(so)&&!isNaN(sc)&&sc>so){const f=x=>hm(x),gap=Math.round((sc-so)/60000),near=gap<=5;GAPS.push({sev:near?'warn':'bad',word:'Timing',title:near?`The selected cause starts ${gap} min after the symptoms, within the data resolution`:`The selected cause starts ${gap} min after the symptoms`,meta:`cause from ${f(sc)} · symptoms from ${f(so)}`,ref:SEL.id,num:'✕',numl:'order'})}}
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
export { analyze, HYP, EV, RULE, ev, rows, fails, evalCrit, critText };
