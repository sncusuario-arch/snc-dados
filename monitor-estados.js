/* Bloco "Monitoramento da adesão por estado". Só lê os dados do painel; não altera nada dele. */
(function () {
  "use strict";

  const MONITOR_LIGADO = true; // false desliga o bloco inteiro

  const NOMES = {
    ac: "Acre", al: "Alagoas", am: "Amazonas", ap: "Amapá", ba: "Bahia", ce: "Ceará", df: "Distrito Federal",
    es: "Espírito Santo", go: "Goiás", ma: "Maranhão", mg: "Minas Gerais", ms: "Mato Grosso do Sul", mt: "Mato Grosso",
    pa: "Pará", pb: "Paraíba", pe: "Pernambuco", pi: "Piauí", pr: "Paraná", rj: "Rio de Janeiro",
    rn: "Rio Grande do Norte", ro: "Rondônia", rr: "Roraima", rs: "Rio Grande do Sul", sc: "Santa Catarina",
    se: "Sergipe", sp: "São Paulo", to: "Tocantins"
  };
  // Posição dos rótulos externos; UF em 100% sem posição aqui recebe só a sigla sobre o estado.
  const CHAMADAS = { ba: [575, 330], df: [540, 495], pr: [215, 500] };
  const ALTURA_LINHA = 24;
  const PASSO_MS = 400; // cada passo é um mês do histórico
  const PAUSA_FINAL_MS = 6000; // tempo parado na situação atual antes de recomeçar
  const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho",
    "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  const SVG = "http://www.w3.org/2000/svg";
  const semMovimento = window.matchMedia("(prefers-reduced-motion: reduce)");

  let raiz, camadaRotulos, dados = null, selecionada = null, corridaNaTela = false, temporizador = null, agendado = false;
  const el = {}, caminhos = {}, linhas = {};

  const n = (v) => v.toLocaleString("pt-BR");
  // Uma casa decimal sempre para baixo: estado incompleto nunca aparece como 100%.
  const pct1 = (feitos, total) => (total ? Math.floor((feitos / total) * 1000) / 10 : 0)
    .toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%";
  const dataBr = (iso) => iso.split("-").reverse().join("/");

  function no(tag, classe, texto) {
    const e = document.createElement(tag);
    if (classe) e.className = classe;
    if (texto !== undefined) e.textContent = texto;
    return e;
  }
  function noSvg(tag, atributos, pai) {
    const e = document.createElementNS(SVG, tag);
    for (const k in atributos) e.setAttribute(k, atributos[k]);
    pai.appendChild(e);
    return e;
  }

  /* ---------- dados ---------- */
  function lerDados() {
    const S = window.__SNC;
    const filtros = S.STATE.filters;
    const porUf = {};
    let semData = false;
    for (const r of S.STATE.raw) {
      // Mesmo recorte de estado e região do painel. O filtro de ano não se aplica:
      // ele reduziria o total ao grupo que aderiu no ano e tudo daria 100%.
      if (filtros.uf && r.uf !== filtros.uf) continue;
      if (filtros.regiao && r.reg !== filtros.regiao) continue;
      const id = String(r.uf).toLowerCase();
      if (!NOMES[id]) continue;
      const u = porUf[id] || (porUf[id] = { id, total: 0, feitos: 0, datas: [] });
      u.total++;
      if (!r.ad) continue;
      u.feitos++;
      if (r.dtAd) u.datas.push(r.dtAd); else semData = true;
    }
    const ufs = Object.values(porUf);
    ufs.forEach((u) => {
      u.datas.sort();
      u.completo = u.total > 0 && u.feitos === u.total;
      u.reta = !u.completo && u.feitos / u.total >= 0.8;
    });
    const todas = ufs.flatMap((u) => u.datas).sort();
    const meses = todas.length ? mesesEntre(todas[0].slice(0, 7), todas[todas.length - 1].slice(0, 7)) : [];
    return { porUf, ufs, historico: !semData && meses.length > 0, meses, anoFiltrado: !!filtros.periodo };
  }

  // Lista "AAAA-MM" do primeiro ao último mês, sem pular nenhum.
  function mesesEntre(ini, fim) {
    const lista = [];
    let [ano, mes] = ini.split("-").map(Number);
    for (let m = ini; m <= fim; m = ano + "-" + String(mes).padStart(2, "0")) {
      lista.push(m);
      if (++mes > 12) { mes = 1; ano++; }
    }
    return lista;
  }

  /* ---------- montagem (uma vez) ---------- */
  function montar() {
    raiz.textContent = "";
    const topo = no("div", "mon-topo");
    topo.append(no("h2", "mon-titulo", "Monitoramento da adesão por estado"), el.aviso = no("p", "mon-aviso"));

    const par = no("div", "mon-par");
    const mapa = no("section", "mon-mapa");
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "-20 -20 653 679");
    svg.setAttribute("aria-label", "Mapa do Brasil por situação de adesão dos municípios");
    svg.setAttribute("role", "group");
    window.SNC_MONITOR_MAPA.forEach((estado) => {
      const p = noSvg("path", { d: estado.path, class: "mon-uf", tabindex: "0", role: "button" }, svg);
      p.addEventListener("click", () => selecionar(estado.id));
      p.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); selecionar(estado.id); }
      });
      caminhos[estado.id] = p;
    });
    camadaRotulos = noSvg("g", {}, svg);
    el.cartao = no("div", "mon-cartao");
    el.cartao.setAttribute("aria-live", "polite");
    el.legenda = no("div", "mon-legenda");
    mapa.append(svg, el.cartao, el.legenda);

    const corrida = no("section", "mon-corrida");
    el.olho = no("div", "mon-olho");
    el.ano = no("p", "mon-sub");
    const eixo = no("div", "mon-eixo");
    eixo.setAttribute("aria-hidden", "true");
    const marcas = no("div");
    [0, 20, 40, 60, 80, 100].forEach((v) => {
      const m = no("i", "", v + "%");
      m.style.left = v + "%";
      marcas.appendChild(m);
    });
    eixo.append(no("span"), marcas, no("span"));
    el.lista = no("ol", "mon-linhas");
    el.nota = no("p", "mon-nota");
    corrida.append(el.olho, no("h3", "", "Corrida dos estados pelos 100%"), el.ano, eixo, el.lista, el.nota);
    par.append(mapa, corrida);

    const credito = no("p", "mon-credito", "Mapa: @svg-maps/brazil, de Victor Cazanave, ");
    const link = no("a", "", "CC BY 4.0");
    link.href = "https://creativecommons.org/licenses/by/4.0/";
    link.target = "_blank";
    link.rel = "noopener";
    credito.append(link, document.createTextNode(" (cores alteradas)."));

    raiz.append(topo, par, credito);
    raiz.hidden = false;

    if ("IntersectionObserver" in window) {
      // Fora da tela o ciclo para; ao voltar, recomeça do primeiro ano.
      new IntersectionObserver((entradas) => {
        const naTela = entradas[entradas.length - 1].isIntersecting;
        if (naTela === corridaNaTela) return;
        corridaNaTela = naTela;
        if (!naTela) return pararCorrida();
        proteger(() => { desenharRotulos(); tocarCorrida(); });
      }, { threshold: 0.1 }).observe(corrida);
    } else {
      corridaNaTela = true;
    }
  }

  /* ---------- mapa ---------- */
  function desenharMapa() {
    Object.entries(caminhos).forEach(([id, p]) => {
      const u = dados.porUf[id];
      p.setAttribute("class", "mon-uf" + (!u ? " mon-fora" : u.completo ? " mon-completo" : u.reta ? " mon-reta" : "") + (id === selecionada ? " mon-sel" : ""));
      p.setAttribute("aria-label", u ? `${NOMES[id]}: ${n(u.feitos)} de ${n(u.total)} municípios` : `${NOMES[id]}: fora do filtro atual`);
    });
    desenharRotulos();
    const completos = dados.ufs.filter((u) => u.completo).map((u) => u.id.toUpperCase()).sort();
    el.legenda.textContent = "";
    [["mon-l-completo", "Concluído (100%)" + (completos.length ? ": " + completos.join(", ") : "")],
     ["mon-l-reta", "80% ou mais"], ["mon-l-demais", "Demais estados"]].forEach(([classe, texto]) => {
      const item = no("span");
      item.append(no("i", classe), document.createTextNode(texto));
      el.legenda.appendChild(item);
    });
    desenharCartao();
  }

  function desenharRotulos() {
    camadaRotulos.textContent = "";
    Object.entries(caminhos).forEach(([id, p]) => {
      const u = dados.porUf[id];
      const caixa = p.getBBox();
      if (!caixa.width) return; // tela ainda oculta
      const x = caixa.x + caixa.width / 2, y = caixa.y + caixa.height / 2;
      if (u && u.completo) noSvg("circle", { cx: x, cy: y, r: 22, class: "mon-pulso" }, camadaRotulos);
      const chamada = u && u.completo && CHAMADAS[id];
      if (!chamada) {
        const classe = "mon-sigla" + (!u ? " mon-clara mon-apagada" : u.completo || u.reta ? "" : " mon-clara");
        noSvg("text", { x, y, class: classe }, camadaRotulos).textContent = id.toUpperCase();
        return;
      }
      const g = noSvg("g", { class: "mon-chamada" }, camadaRotulos);
      noSvg("path", { d: `M${x} ${y}L${chamada[0]} ${chamada[1]}` }, g);
      noSvg("rect", { x: chamada[0] - 57, y: chamada[1] - 18, width: 114, height: 36, rx: 18 }, g);
      noSvg("text", { x: chamada[0], y: chamada[1] + 1 }, g).textContent = id.toUpperCase() + " 100%";
      g.addEventListener("click", () => selecionar(id));
    });
  }

  function selecionar(id) {
    selecionada = id;
    proteger(desenharMapa);
  }

  function desenharCartao() {
    el.cartao.textContent = "";
    const u = selecionada && dados.porUf[selecionada];
    if (!u) {
      el.cartao.appendChild(no("p", "mon-dica", "Toque em um estado para ver os municípios."));
      return;
    }
    const uf = u.id.toUpperCase();
    const linha = no("div", "mon-cartao-linha");
    linha.append(no("strong", "", `${uf} ${n(u.feitos)}/${n(u.total)}`), no("span", "", `${NOMES[u.id]} · ${pct1(u.feitos, u.total)}`));
    const barra = no("div", "mon-barra");
    const cheio = no("i", u.completo ? "mon-completo" : u.reta ? "mon-reta" : "");
    cheio.style.width = (u.total ? (u.feitos / u.total) * 100 : 0) + "%";
    barra.appendChild(cheio);
    const estados = typeof SNC_ESTADOS_DATA !== "undefined" ? SNC_ESTADOS_DATA : {};
    const e = estados[uf];
    const situacao = uf === "DF"
      ? "DF conta como ente municipal; sem adesão estadual separada."
      : !e ? "Adesão do estado: sem registro na base."
      : `Adesão do estado: ${e.sit}${e.dtAd ? " em " + dataBr(e.dtAd) : ""}.`;
    el.cartao.append(linha, barra, no("p", "mon-dica", situacao));
  }

  /* ---------- corrida ---------- */
  function ate(u, corte) {
    if (corte === null) return u.feitos;
    let q = 0;
    while (q < u.datas.length && u.datas[q].slice(0, 7) <= corte) q++;
    return q;
  }

  // corte = "AAAA-MM"; null: situação atual, sem histórico.
  function desenharCorrida(corte) {
    const anoAnterior = corte === null ? null : (Number(corte.slice(0, 4)) - 1) + "-12";
    const itens = dados.ufs.map((u) => {
      // Quem está em 100% hoje fica parado; só os demais percorrem o histórico.
      const feitos = u.completo ? u.feitos : ate(u, corte);
      const completo = u.total > 0 && feitos === u.total;
      return { u, feitos, completo, fracao: feitos / u.total, chegada: completo && corte !== null ? u.datas[u.datas.length - 1] : "" };
    }).sort((a, b) => (b.completo - a.completo) || a.chegada.localeCompare(b.chegada) || (b.fracao - a.fracao) || a.u.id.localeCompare(b.u.id));

    Object.values(linhas).forEach((l) => { l.li.hidden = true; });
    itens.forEach((item, pos) => {
      const id = item.u.id;
      let l = linhas[id];
      if (!l) {
        const li = no("li", "mon-linha"), nome = no("b"), sigla = no("span", "", id.toUpperCase()), nota = no("small");
        const pista = no("div", "mon-pista"), avanco = no("s"), largada = no("u"), marcador = no("i", "", id.toUpperCase()), valor = no("strong");
        li.title = NOMES[id];
        nome.append(sigla, nota);
        pista.append(avanco, largada, marcador);
        li.append(nome, pista, valor);
        el.lista.appendChild(li);
        l = linhas[id] = { li, nota, avanco, largada, marcador, valor };
      }
      l.li.hidden = false;
      l.li.style.transform = `translateY(${pos * ALTURA_LINHA}px)`;
      l.li.className = "mon-linha" + (item.completo ? " mon-completo" : item.fracao >= 0.8 ? " mon-reta" : "");
      l.nota.textContent = item.completo
        ? (corte !== null ? `${pos + 1}º a chegar` : "completo")
        : "faltam " + n(item.u.total - item.feitos);
      const agora = item.fracao * 100;
      const parado = corte === null || item.completo;
      const antes = parado ? agora : (ate(item.u, anoAnterior) / item.u.total) * 100;
      l.marcador.style.left = agora + "%";
      l.largada.style.left = antes + "%";
      l.largada.hidden = parado;
      l.avanco.style.left = antes + "%";
      l.avanco.style.width = (agora - antes) + "%";
      l.valor.textContent = pct1(item.feitos, item.u.total);
    });
    el.lista.style.height = itens.length * ALTURA_LINHA + "px";
    const prontos = dados.ufs.filter((u) => u.completo).length;
    if (prontos === dados.ufs.length || corte === null) {
      el.ano.textContent = "Situação atual";
    } else {
      const quando = `${MESES[Number(corte.slice(5, 7)) - 1]} de ${corte.slice(0, 4)}`;
      el.ano.textContent = (prontos ? "Em disputa: adesões" : "Adesões") + " acumuladas até " + quando;
    }
  }

  function pararCorrida() {
    clearTimeout(temporizador);
    temporizador = null;
  }

  // Percorre o histórico em ciclo enquanto a corrida está na tela.
  // Com "reduzir movimento" ou sem histórico, mostra a situação atual parada.
  function tocarCorrida() {
    pararCorrida();
    if (!dados.historico) return desenharCorrida(null);
    const meses = dados.meses;
    if (semMovimento.matches || dados.ufs.every((u) => u.completo)) return desenharCorrida(meses[meses.length - 1]);
    let i = 0;
    const passo = () => proteger(() => {
      desenharCorrida(meses[i]);
      const noFim = i >= meses.length - 1;
      i = noFim ? 0 : i + 1;
      temporizador = setTimeout(passo, noFim ? PAUSA_FINAL_MS : PASSO_MS);
    });
    passo();
  }

  /* ---------- ciclo ---------- */
  function atualizar() {
    pararCorrida();
    dados = lerDados();
    if (!dados.ufs.length) { raiz.hidden = true; return; }
    if (!el.lista) montar();
    raiz.hidden = false;
    if (selecionada && !dados.porUf[selecionada]) selecionada = null;
    el.aviso.textContent = dados.anoFiltrado ? "O filtro de ano não se aplica a este bloco: ele mostra a situação atual." : "";
    el.olho.textContent = dados.historico ? "Histórico por data de adesão" : "Ranking atual";
    el.nota.textContent = dados.historico
      ? "Montada com a data de adesão dos municípios que hoje têm adesão publicada; saídas anteriores não aparecem. Quem já está em 100% fica parado no topo. Círculo vazio: posição no ano anterior. Linha: avanço no ano."
      : "A base carregada não traz a data de todas as adesões; por isso não há histórico.";
    desenharMapa();
    if (corridaNaTela) tocarCorrida();
    else desenharCorrida(dados.historico ? dados.meses[dados.meses.length - 1] : null);
  }

  // Um erro aqui esconde só este bloco; o resto do painel continua.
  function proteger(fn) {
    try { fn(); } catch (erro) {
      pararCorrida();
      if (raiz) raiz.hidden = true;
      console.warn("Monitoramento por estado desativado:", erro);
    }
  }

  function agendar() {
    if (agendado) return;
    agendado = true;
    setTimeout(() => { agendado = false; proteger(atualizar); }, 0);
  }

  document.addEventListener("DOMContentLoaded", () => proteger(() => {
    raiz = document.getElementById("mon-root");
    const cards = document.getElementById("kpiRow");
    if (!MONITOR_LIGADO || !raiz || !cards || !window.__SNC || !window.SNC_MONITOR_MAPA) return;
    // O painel redesenha os cards a cada filtro, planilha ou atualização: esse é o sinal.
    new MutationObserver(agendar).observe(cards, { childList: true });
    semMovimento.addEventListener("change", agendar);
    atualizar();
  }));
})();
