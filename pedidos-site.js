/* ===================================================================================
   PEDIDOS DO SITE — integra www.ocularrent.com.br ao módulo.
   1) publica em publico/catalogo os preços e os períodos ocupados (sem nome de cliente);
   2) recebe os pedidos (coleção pedidos), gera o contrato, reserva as unidades e efetiva.
   Carregado depois do script principal; usa as funções dele.
   =================================================================================== */
const SITE={pedidos:[],pub:null,parar:null,filtro:'abertos',arqs:{},url:'https://www.ocularrent.com.br/minha-locacao.html'};
const RESERVA_H=48;
const DOCS_SITE={contratoSocial:'Contrato social',cnh:'CNH',comprovante:'Comprovante de endereço',assinado:'Contrato assinado',pix:'Comprovante do PIX'};
const ST_SITE={analise:['Novo: validar','t-warn'],correcao:['Aguardando correção','t-mute'],aprovado:['Aguardando assinatura e PIX','t-info'],conferencia:['Conferir assinatura e PIX','t-warn'],efetivado:['Efetivado','t-ok'],recusado:['Recusado','t-bad'],cancelado:['Cancelado','t-mute']};
const pedById=id=>SITE.pedidos.find(p=>p.id===id);
const contDoPedido=p=>p.contratoId&&DB.contratos.find(c=>c.id===p.contratoId);
const fdhSite=ms=>new Date(ms).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});

// ---------- reserva: contrato liberado ao cliente segura as unidades até o prazo (ou até a conferência) ----------
const reservaSite=c=>!!c.pedidoId&&pendenteCont(c)&&(c.reservaFirme||(c.reservaAte||0)>Date.now());
const _livreNoPeriodo=livreNoPeriodo;
livreNoPeriodo=function(eqId,ini,fim,ignorar){return _livreNoPeriodo(eqId,ini,fim,ignorar)&&!DB.contratos.some(c=>c.id!==ignorar&&reservaSite(c)&&c.inicio<=fim&&ini<=c.fim&&c.itens.some(i=>i.eqId===eqId))};
const _ocupacoes=ocupacoes;
ocupacoes=function(eqId){return _ocupacoes(eqId).concat(DB.contratos.filter(c=>reservaSite(c)&&c.itens.some(i=>i.eqId===eqId)))};

// ---------- catálogo público ----------
function catalogoSite(){const h=hoje(),C=DB.config;
  return {empresa:{razao:C.razao,cnpj:C.cnpj,endereco:C.endereco,email:C.email,telefone:C.telefone||'',localRetirada:C.localRetirada},
    modelos:DB.modelos.filter(m=>!m.ocultoSite).map(m=>({id:m.id,nome:m.nome,categoria:m.categoria,diaria:+m.diaria||0,semanal:+m.semanal||0,quinzenal:+m.quinzenal||0,mensal:+m.mensal||0,
      unidades:DB.equipamentos.filter(e=>e.modeloId===m.id&&!['Manutenção','Baixado','Locado'].includes(e.manual)).map(e=>DB.contratos.filter(c=>c.fim>=h&&(c.status==='Efetivado'||reservaSite(c))&&c.itens.some(i=>i.eqId===e.id)).map(c=>c.status==='Efetivado'||c.reservaFirme?[c.inicio,c.fim]:[c.inicio,c.fim,c.reservaAte]))})).filter(m=>m.unidades.length)}}
async function publicarCatalogo(){if(!DB||!NUVEM.pronto||!AUTH.user||SITE.pub===null)return;const d=JSON.stringify(catalogoSite());if(d===SITE.pub)return;const ant=SITE.pub;SITE.pub=d;
  try{await NUVEM.F.setDoc(fdoc('publico','catalogo'),{d,t:NUVEM.F.serverTimestamp()})}catch(e){SITE.pub=ant;SITE.erro=msgAuth(e);console.error('Catálogo do site não publicado',e)}}
const _save=save;
save=function(){const r=_save.apply(this,arguments);publicarCatalogo();return r};

// ---------- recebimento em tempo real ----------
const _abrirApp=abrirApp;
abrirApp=function(){_abrirApp.apply(this,arguments);ligarSite()};
function ligarSite(){if(SITE.parar)return;const {F}=NUVEM;
  F.getDoc(fdoc('publico','catalogo')).then(s=>{SITE.pub=s.exists()?s.data().d:'';publicarCatalogo()}).catch(e=>{SITE.erro=msgAuth(e);console.error(e)});
  SITE.parar=F.onSnapshot(F.collection(NUVEM.db,'pedidos'),q=>{SITE.erro='';SITE.pedidos=q.docs.map(d=>({...d.data(),id:d.id})).sort((a,b)=>b.criado-a.criado);if(DB&&NUVEM.pronto){sincronizarPedidos();atualizacaoRemota()}},e=>{SITE.erro=msgAuth(e);console.error(e)})}
const _aoSair=aoSair;
aoSair=function(){if(SITE.parar)SITE.parar();SITE.parar=null;SITE.pedidos=[];SITE.pub=null;_aoSair.apply(this,arguments)};
// mantém contrato e pedido coerentes quando um dos lados muda
function sincronizarPedidos(){let mud=false;
  SITE.pedidos.forEach(p=>{const c=contDoPedido(p);if(!c)return;
    if(p.status==='conferencia'&&pendenteCont(c)&&!c.reservaFirme){c.reservaFirme=true;mud=true}
    if((p.status==='cancelado'||p.status==='recusado')&&pendenteCont(c)){c.status='Cancelado';mud=true}
    if((c.status==='Efetivado'||c.status==='Encerrado')&&['aprovado','conferencia'].includes(p.status))atualizarPedido(p.id,{status:'efetivado'}).catch(console.error)});
  if(mud)save()}
const atualizarPedido=(id,d)=>NUVEM.F.updateDoc(fdoc('pedidos',id),{...d,atualizado:Date.now(),por:AUTH.user.uid});
const pendSite=()=>SITE.pedidos.filter(p=>p.status==='analise'||p.status==='conferencia').length;

// ---------- arquivos do cliente ----------
async function lerArqSite(pid,k){const {F}=NUVEM,h=await F.getDoc(fdoc('pedidos',pid,'arquivos',k));if(!h.exists())throw new Error('arquivo não encontrado');const m=h.data();
  const ps=await Promise.all([...Array(m.n)].map((_,i)=>F.getDoc(fdoc('pedidos',pid,'arquivos',k,'p',String(i)))));if(ps.some(x=>!x.exists()))throw new Error('arquivo incompleto; peça ao cliente para reenviar');
  const tipo=['application/pdf','image/jpeg','image/png'].includes(m.tipo)?m.tipo:'application/octet-stream';return {nome:m.nome,tipo,blob:new Blob(ps.map(x=>x.data().b.toUint8Array()),{type:tipo})}}
async function verArqSite(pid,k){const w=janelaCarregando();try{mostrarArq(w,await lerArqSite(pid,k))}catch(e){if(w)w.close();alert('Não foi possível abrir: '+(e.message||e))}}
async function apagarDocsSite(pid){if(!confirm('Apagar definitivamente os documentos enviados neste pedido? O contrato assinado arquivado no módulo não é afetado.'))return;const {F}=NUVEM;
  try{for(const k of Object.keys(DOCS_SITE)){const h=await F.getDoc(fdoc('pedidos',pid,'arquivos',k));if(!h.exists())continue;for(let i=0;i<(h.data().n||0);i++)await F.deleteDoc(fdoc('pedidos',pid,'arquivos',k,'p',String(i)));await F.deleteDoc(fdoc('pedidos',pid,'arquivos',k))}
    await atualizarPedido(pid,{docsApagados:true});alert('Documentos apagados.')}catch(e){alert(msgAuth(e))}}

// ---------- análise: gerar e liberar o contrato ----------
const itensPedido=p=>(p.itens||[]).filter(i=>i&&i.modeloId).map(i=>({modeloId:i.modeloId,qtd:Math.max(1,Math.min(20,+i.qtd||1)),m:modById(i.modeloId)}));
function abrirValidacao(id){const p=pedById(id);if(isNaN(new Date(p.inicio+'T12:00'))||!itensPedido(p).length){alert('Este pedido chegou com dados inválidos e só pode ser recusado.');return recusarPedido(id)}
  const cl=p.cliente,its=itensPedido(p),fim=addD(p.inicio,p.dias-1),inval=its.some(i=>!i.m);
  const {faltas}=inval?{faltas:['modelo que não existe mais no cadastro']}:alocar(its.map(i=>({...i,valorUnit:0})),p.inicio,fim,p.contratoId);
  const bruto=inval?0:its.reduce((s,i)=>s+i.qtd*precoModelo(i.m,p.dias),0),passou=p.inicio<hoje();
  const falta=[['repCpf','CPF do representante'],['pix','Chave PIX']].filter(([k])=>!DB.config[k]).map(x=>x[1]);
  const lin=[['Contratante',`<b>${esc(cl.nome)}</b> (${cl.tipo==='PJ'?'PJ':'PF'})`],[cl.tipo==='PJ'?'CNPJ':'CPF',esc(cl.doc)],...(cl.tipo==='PJ'?[['Representante',esc(cl.rep)]]:[]),['Endereço',esc([cl.endereco,cl.cep,cl.cidade].filter(Boolean).join(' – '))],['Local de uso',esc(cl.localUso||'o mesmo')],['Contato',esc(cl.telefone)+' · '+esc(cl.email)],['Período',`${fd(p.inicio)} a ${fd(fim)} (${+p.dias} dias)`],['Equipamentos',its.map(i=>`${i.qtd} × ${esc(i.m?.nome||'modelo removido')}`).join('<br>')],['Preço de tabela',brl(bruto)]];
  abrirModal(`<div style="padding:4px 8px"><h3 style="margin-top:0">Validar pedido do site</h3><table class="kv">${lin.map(l=>`<tr><td>${l[0]}</td><td>${l[1]}</td></tr>`).join('')}</table>
   <h4>Documentos: confira se os dados batem</h4><div class="row">${Object.keys(p.docs||{}).filter(k=>DOCS_SITE[k]).map(k=>`<button class="sm sec" onclick="verArqSite('${p.id}','${k}')">📎 ${DOCS_SITE[k]}</button>`).join('')}</div>
   ${faltas.length?`<p class="warn">⚠ Sem unidade livre: ${faltas.map(esc).join('; ')}. Devolva ao cliente para escolher outra data ou recuse.</p>`:''}${passou?'<p class="warn">⚠ A data de retirada já passou. Devolva ao cliente para escolher outra data.</p>':''}${falta.length?`<p class="warn">⚠ Preencha em Configurações antes de liberar: ${falta.join(', ')}.</p>`:''}
   <form class="grid g2" style="margin-top:14px" onsubmit="liberarContrato(event,'${p.id}')"><div><label>Desconto (opcional: "10%" ou valor em R$)</label><input name="desconto"></div><div><label>Observação que entra no contrato (opcional)</label><input name="obs"></div>
   <div class="row" style="grid-column:1/-1"><button class="ok" ${faltas.length||passou||falta.length?'disabled style="opacity:.5"':''}>✅ Aprovar e liberar contrato</button><button type="button" class="sec" onclick="devolverPedido('${p.id}')">↩ Devolver para correção</button><button type="button" class="danger" onclick="recusarPedido('${p.id}')">Recusar</button></div></form>
   <p class="muted">Ao aprovar, o contrato e o PIX aparecem na área do cliente e as unidades ficam reservadas por ${RESERVA_H} horas.</p></div>`,true)}
function prazoReserva(ini){return Math.max(Date.now()+2*36e5,Math.min(Date.now()+RESERVA_H*36e5,new Date(ini+'T18:00').getTime()))}
// chave PIX: "52.973.470/0001-35 (CNPJ)" → 52973470000135; e-mail, +55… e chave aleatória seguem como estão
function chavePix(s){s=String(s||'').replace(/\(.*?\)/g,'').trim();if(s.includes('@'))return s.toLowerCase();if(s.startsWith('+'))return '+'+dgt(s);if(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s))return s.toLowerCase();return s.toUpperCase().replace(/[^0-9A-Z]/g,'')}
// documento completo que o cliente vê e imprime (com o mesmo visual do módulo)
function htmlContrato(c){const css=[...document.styleSheets].flatMap(s=>{try{return [...s.cssRules]}catch(e){return []}}).filter(r=>r.selectorText&&/^(\.doc|:root)/.test(r.selectorText)).map(r=>r.cssText).join('\n');
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><title>Contrato ${esc(c.numero)}</title><style>${css}\nbody{margin:0;font-family:Calibri,"Segoe UI",Arial,sans-serif;color:#1d2733}table{width:100%;border-collapse:collapse;font-size:13px}.doc{border:0}@page{margin:16mm}@media print{.doc{padding:0;max-width:none}}</style></head><body>${docContrato(c)}</body></html>`}
function dadosLiberacao(c){const n=c.dias>31?Math.ceil(c.dias/30):1;
  return {status:'aprovado',motivo:'',contratoId:c.id,contratoNumero:c.numero,contratoHtml:htmlContrato(c),total:c.total,parcelas:n,pixValor:n===1?c.total:Math.round(c.total*Math.min(30,c.dias)/c.dias*100)/100,pixChave:chavePix(DB.config.pix),pixCidade:DB.config.cidade||'São Paulo',reservaAte:c.reservaAte}}
async function liberarContrato(ev,id){ev.preventDefault();const f=ev.target,p=pedById(id);if(p.status!=='analise')return alert('Este pedido mudou de situação. Atualize a tela.');
  const fim=addD(p.inicio,p.dias-1),ped=itensPedido(p).map(i=>({modeloId:i.modeloId,qtd:i.qtd,valorUnit:precoModelo(i.m,p.dias)}));
  const {itens,faltas}=alocar(ped,p.inicio,fim,p.contratoId);if(faltas.length)return alert('Sem unidades suficientes:\n'+faltas.join('\n'));
  const bruto=itens.reduce((s,i)=>s+i.valor,0),desc=f.desconto.value.trim(),d=aplicarDesconto(bruto,desc);
  if(!(d.total>0))return alert('O valor total precisa ser maior que zero.');
  if(!confirm(`Liberar o contrato para ${p.cliente.nome}?\n\nTotal: ${brl(d.total)}\nPeríodo: ${fd(p.inicio)} a ${fd(fim)}`))return;
  const cl={};['tipo','nome','doc','rep','endereco','cep','cidade','telefone','email','localUso'].forEach(k=>cl[k]=String(p.cliente[k]||''));
  const c={id:uid(),numero:numero('OR-C'),status:'Enviado',data:hoje(),origem:'site',pedidoId:p.id,cliente:cl,inicio:p.inicio,dias:p.dias,fim,itens,bruto,desconto:desc,descValor:d.valor,total:d.total,obs:f.obs.value.trim(),reservaAte:prazoReserva(p.inicio)};
  try{await atualizarPedido(id,dadosLiberacao(c))}catch(e){return alert('O contrato não foi liberado: '+msgAuth(e))}
  c.clienteId=guardarCliente(cl).id;DB.contratos.unshift(c);save();fecharModal();render();avisarCliente(id)}
async function renovarReserva(id){const p=pedById(id),c=contDoPedido(p);if(!c||!pendenteCont(c))return alert('O contrato deste pedido não está mais em aberto.');
  if(c.inicio<hoje())return alert('A data de retirada já passou. Edite o contrato em Envio de Contrato antes de reenviar.');
  const ch=checarUnidades(c);if(ch.faltas.length)return alert('Sem unidade livre no período: '+ch.faltas.join(', '));
  if(!confirm(`Reenviar o contrato atualizado e renovar a reserva por até ${RESERVA_H} horas?`))return;
  const novo={...c,itens:ch.novos,reservaAte:prazoReserva(c.inicio)};delete novo.reservaFirme;
  try{await atualizarPedido(id,{...dadosLiberacao(novo),inicio:c.inicio,dias:c.dias,fim:c.fim})}catch(e){return alert(msgAuth(e))}
  Object.assign(c,novo);delete c.reservaFirme;save();render();avisarCliente(id)}
async function devolverPedido(id){const m=prompt('O que o cliente precisa corrigir? (ele verá esta mensagem)');if(!m||!m.trim())return;try{await atualizarPedido(id,{status:'correcao',motivo:m.trim()});fecharModal();avisarCliente(id,'correcao')}catch(e){alert(msgAuth(e))}}
async function recusarPedido(id){const m=prompt('Motivo da recusa (o cliente verá esta mensagem):');if(!m||!m.trim())return;try{await atualizarPedido(id,{status:'recusado',motivo:m.trim()});fecharModal()}catch(e){alert(msgAuth(e))}}
async function devolverAssinatura(id){const p=pedById(id),c=contDoPedido(p);if(!c||!pendenteCont(c))return alert('O contrato deste pedido não está mais em aberto.');
  const m=prompt('O que está pendente? Ex.: "Falta assinatura na última página" ou "PIX não localizado".');if(!m||!m.trim())return;const ate=prazoReserva(c.inicio);
  try{await atualizarPedido(id,{status:'aprovado',motivo:m.trim(),reservaAte:ate})}catch(e){return alert(msgAuth(e))}c.reservaAte=ate;delete c.reservaFirme;save();fecharModal();render();avisarCliente(id,'correcao')}

// ---------- conferência: assinatura + PIX → efetivar ----------
function abrirConferencia(id){const p=pedById(id),c=contDoPedido(p);if(!c)return alert('O contrato deste pedido foi excluído do módulo.');const ch=checarUnidades(c);
  abrirModal(`<div style="padding:4px 8px"><h3 style="margin-top:0">Conferir e efetivar ${esc(c.numero)}</h3><table class="kv"><tr><td>Contratante</td><td><b>${esc(c.cliente.nome)}</b></td></tr><tr><td>Período</td><td>${fd(c.inicio)} a ${fd(c.fim)}</td></tr><tr><td>Unidades</td><td>${ch.novos.map(i=>esc(eqById(i.eqId)?.nome)).join(', ')}</td></tr><tr><td>PIX esperado</td><td><b>${brl(p.pixValor)}</b>${p.parcelas>1?` (parcela 1 de ${p.parcelas})`:''}, identificador ${esc(String(c.numero).replace(/[^A-Za-z0-9]/g,''))}<br><span class="muted">cliente informou o pagamento em ${p.pix?.em?fdhSite(p.pix.em):'—'}</span></td></tr></table>
  <div class="row" style="margin:12px 0"><button class="sm sec" onclick="verArqSite('${p.id}','assinado')">📎 Contrato assinado</button>${p.pix?.comprovante?`<button class="sm sec" onclick="verArqSite('${p.id}','pix')">📎 Comprovante do PIX</button>`:'<span class="muted">sem comprovante anexado</span>'}<button class="sm sec" onclick="abrirModal(docContrato(DB.contratos.find(x=>x.id==='${c.id}')))">Contrato original</button></div>
  ${ch.faltas.length?`<p class="warn">⚠ Sem unidade livre: ${ch.faltas.map(esc).join(', ')}.</p>`:''}
  <form class="grid g2" onsubmit="efetivarSite(event,'${p.id}')"><div><label>Data da assinatura</label><input type="date" name="ass" required value="${hoje()}"></div><div><label>Data em que o PIX entrou na conta</label><input type="date" name="pg" required value="${hoje()}"></div>
  <label style="grid-column:1/-1;font-weight:normal;font-size:14px"><input type="checkbox" style="width:auto" required> Conferi as assinaturas no contrato</label><label style="grid-column:1/-1;font-weight:normal;font-size:14px"><input type="checkbox" style="width:auto" required> Confirmei no extrato do banco o recebimento de ${brl(p.pixValor)}</label>
  <div class="row" style="grid-column:1/-1"><button class="ok" id="btnEfSite" ${ch.faltas.length?'disabled style="opacity:.5"':''}>✅ Efetivar locação</button><button type="button" class="sec" onclick="devolverAssinatura('${p.id}')">↩ Devolver ao cliente</button></div></form></div>`,true)}
async function efetivarSite(ev,id){ev.preventDefault();const f=ev.target,p=pedById(id),c=contDoPedido(p);if(!c||!pendenteCont(c))return alert('O contrato deste pedido não está mais em aberto.');const ch=checarUnidades(c);if(ch.faltas.length)return alert('Unidade(s) indisponível(is): '+ch.faltas.join(', '));
  const b=document.getElementById('btnEfSite');b.disabled=true;b.textContent='Arquivando…';
  try{const a=await lerArqSite(id,'assinado');await ARQ.put(c.id,a);c.arquivo={nome:a.nome,tam:a.blob.size,data:hoje()}}catch(e){b.disabled=false;b.textContent='✅ Efetivar locação';return alert('Não foi possível arquivar o contrato assinado: '+(e.message||e))}
  c.itens=ch.novos;c.status='Efetivado';c.dataAssinatura=f.ass.value;delete c.reservaAte;delete c.reservaFirme;gerarCobrancas(c);
  const l=DB.lancamentos.find(x=>x.contratoId===c.id&&x.parcela===1&&!x.pago);if(l){l.pago=true;l.dataPag=f.pg.value}
  save();fecharModal();render();try{await atualizarPedido(id,{status:'efetivado',motivo:''})}catch(e){return alert('Contrato efetivado no módulo, mas a área do cliente não foi atualizada: '+msgAuth(e))}avisarCliente(id,'efetivado')}

// ---------- aviso ao cliente (o envio é seu: abre o WhatsApp ou o e-mail com o texto pronto) ----------
const TXT_SITE={aprovado:p=>`Seu contrato de locação está liberado. Acesse sua área no site para ler, assinar e pagar por PIX. A reserva vale até ${fdhSite(p.reservaAte)}.`,correcao:p=>`Seu pedido de locação precisa de um ajuste: ${p.motivo}`,efetivado:p=>`Sua locação está confirmada. A retirada é em ${fd(p.inicio)}, em ${DB.config.localRetirada}.`};
function avisarCliente(id,tipo){setTimeout(()=>{const p=pedById(id);if(!p)return;const t=tipo||'aprovado',txt=`Olá, ${p.cliente.rep||p.cliente.nome}.\n\n${TXT_SITE[t](p)}\n\n${SITE.url}\n\nOcularRent`,w=waLink(p.cliente.telefone);
  abrirModal(`<div style="padding:4px 8px"><h3 style="margin-top:0">Avisar o cliente</h3><p>A área dele no site já foi atualizada. Envie também um aviso:</p><p style="white-space:pre-wrap;background:#F5F8FA;border:1px solid var(--line);border-radius:6px;padding:12px">${esc(txt)}</p><div class="row">${w?`<a class="btnlike" target="_blank" rel="noopener" href="${esc(w+'?text='+encodeURIComponent(txt))}">Abrir WhatsApp</a>`:''}<a class="btnlike sec2" href="${esc('mailto:'+encodeURIComponent(p.cliente.email)+'?subject='+encodeURIComponent('OcularRent · Sua locação')+'&body='+encodeURIComponent(txt))}">Abrir e-mail</a><button class="sec" onclick="fecharModal()">Fechar</button></div></div>`,true)},400)}

// ---------- tela ----------
function vPedidosSite(){const ab=['analise','correcao','aprovado','conferencia'],L=SITE.pedidos.filter(p=>SITE.filtro==='todos'||ab.includes(p.status));
  const ac=p=>{const c=contDoPedido(p),b=[];if(p.status==='analise')b.push(`<button class="sm ok" onclick="abrirValidacao('${p.id}')">Validar</button>`);
    if(p.status==='conferencia')b.push(`<button class="sm ok" onclick="abrirConferencia('${p.id}')">Conferir e efetivar</button>`);
    if(p.status==='aprovado')b.push(`<button class="sm sec" onclick="avisarCliente('${p.id}')">Avisar cliente</button>`,`<button class="sm sec" onclick="renovarReserva('${p.id}')">Reenviar / renovar</button>`,`<button class="sm danger" onclick="recusarPedido('${p.id}')">Recusar</button>`);
    if(c)b.push(acoesDoc(c));if(['recusado','cancelado','efetivado'].includes(p.status)&&AUTH.admin()&&!p.docsApagados)b.push(`<button class="sm sec" onclick="apagarDocsSite('${p.id}')">Apagar documentos</button>`);return b.join('')};
  return `<h2>Pedidos do Site</h2>${SITE.erro?`<div class="alerta" style="margin-bottom:14px">Não foi possível falar com o site: ${esc(SITE.erro)} Confira se as novas regras do Firestore foram publicadas.</div>`:''}
  <div class="card"><div class="row" style="margin-bottom:10px"><p class="muted" style="margin:0;flex:1">1. Valide os documentos e libere o contrato · 2. O cliente assina e paga · 3. Confira o PIX no banco e efetive.</p><select style="width:auto" onchange="SITE.filtro=this.value;render()"><option value="abertos">Em andamento</option><option value="todos" ${SITE.filtro==='todos'?'selected':''}>Todos</option></select></div>
  ${L.length?`<table><thead><tr><th>Recebido</th><th>Cliente</th><th>Equipamentos</th><th>Período</th><th class="num">Valor</th><th>Situação</th><th>Ações</th></tr></thead><tbody>${L.map(p=>{const s=ST_SITE[p.status]||[p.status,'t-mute'],v=p.status==='aprovado'&&p.reservaAte<Date.now();return `<tr><td>${fdhSite(p.criado)}</td><td>${esc(p.cliente.nome)}<br><span class="muted">${esc(p.cliente.telefone)}</span></td><td class="muted">${itensPedido(p).map(i=>`${i.qtd} × ${esc(i.m?.nome||'modelo removido')}`).join('<br>')}</td><td>${fd(p.inicio)}<br><span class="muted">${+p.dias} dias</span></td><td class="num">${brl(p.total||p.estimativa)}${p.total?'':'<br><span class="muted">estimado</span>'}</td><td><span class="tag ${s[1]}">${esc(s[0])}</span>${p.status==='aprovado'?`<br><span class="${v?'warn':'muted'}">${v?'reserva vencida':'até '+fdhSite(p.reservaAte)}</span>`:''}${p.contratoNumero?`<br><span class="muted">${esc(p.contratoNumero)}</span>`:''}</td><td><div class="row">${ac(p)}</div></td></tr>`}).join('')}</tbody></table>`:'<div class="empty">Nenhum pedido em andamento.</div>'}</div>
  <div class="card"><h3 style="margin-top:0">Vitrine do site</h3><p class="muted" style="margin-top:0">Preços, unidades e períodos ocupados vão para o site automaticamente a cada alteração, sem nome de cliente. Desmarque o que não deve aparecer. Modelos sem preço na tabela não são exibidos.</p>
  <div class="grid g3">${DB.modelos.map(m=>`<label style="font-weight:normal;font-size:14px;color:inherit"><input type="checkbox" style="width:auto" ${m.ocultoSite?'':'checked'} onchange="const m=modById('${m.id}');if(this.checked)delete m.ocultoSite;else m.ocultoSite=true;save()"> ${esc(m.nome)}</label>`).join('')}</div></div>`}

ABAS.splice(3,0,['site','🌐 Pedidos do Site']);
const _renderSite=render;
render=function(){const r=_renderSite.apply(this,arguments);if(!DB||!AUTH.dek)return r;const n=pendSite();
  if(n){const b=[...document.querySelectorAll('#nav button')].find(x=>x.textContent.includes('Pedidos do Site'));if(b&&!b.querySelector('.badge'))b.insertAdjacentHTML('beforeend',` <span class="badge">${n}</span>`);
    if(aba==='inicio')document.querySelector('#view h2')?.insertAdjacentHTML('afterend',`<div class="alerta" style="margin-bottom:14px;padding:10px 14px">🌐 <b>${n} pedido(s) do site</b> aguardando você. <a href="#" onclick="ir('site');return false">Abrir</a></div>`)}
  return r};
// a reserva vence com o tempo: republica a agenda e atualiza a tela
setInterval(()=>{if(DB&&NUVEM.pronto)publicarCatalogo()},60000);
if(AUTH.user&&NUVEM.pronto){ligarSite();render()}
