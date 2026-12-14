// Vitrine animada do topo. Para trocar um destaque, edite a lista abaixo.
(() => {
  const D = [
    {g:"ela", marca:"Paradoxe", nome:"Prada Paradoxe", tipo:"Perfume feminino · 90 ml", img:"paradoxe", link:"https://link.amazon/B07Hsl81T", luz:"#F3E3DA", fim:"#D9C3B6"},
    {g:"ele", marca:"1 Million", nome:"1 Million", tipo:"Paco Rabanne · 100 ml", img:"million", link:"https://link.amazon/B047sdXxI", luz:"#5A4522"},
    {g:"ela", marca:"La Vie", nome:"La Vie est Belle", tipo:"Lancôme · perfume feminino", img:"lavie", link:"https://link.amazon/B0gWrfBoA", luz:"#F6E4E6", fim:"#DFC6C9"},
    {g:"ele", marca:"Invicta", nome:"Invicta Pro Diver", tipo:"Relógio masculino", img:"invicta", link:"https://link.amazon/B0fxIX7Uj", luz:"#35424E"},
    {g:"ela", marca:"Calvin", nome:"Calvin Klein", tipo:"Bolsa transversal", img:"bolsa", link:"https://link.amazon/B02iNozVk", luz:"#F0E4D6", fim:"#D6C2AC"},
    {g:"ele", marca:"Ray-Ban", nome:"Ray-Ban Justin", tipo:"Óculos de sol", img:"rayban", link:"https://link.amazon/B01je9OHB", luz:"#38443A"},
    {g:"ela", marca:"Swarovski", nome:"Swarovski Una Angelic", tipo:"Colar de cristais", img:"colar", link:"https://link.amazon/B0drYI7mO", luz:"#F4E6DF", fim:"#D8C2BA"},
    {g:"ele", marca:"Giò", nome:"Acqua di Giò", tipo:"Giorgio Armani · perfume masculino", img:"acqua", link:"https://link.amazon/B02EokcMF", luz:"#2F4650"},
    {g:"ela", marca:"Dior", nome:"Dior Backstage Glow", tipo:"Paleta de iluminadores", img:"dior", link:"https://link.amazon/B0e6assmC", luz:"#F5E6E8", fim:"#DCC4C8"},
    {g:"ele", marca:"212 VIP", nome:"212 VIP Men", tipo:"Carolina Herrera · 200 ml", img:"vip", link:"https://link.amazon/B0f1dcm8U", luz:"#3A4150"},
  ];
  const palco = document.querySelector(".palco");
  if (!palco) return;
  const calmo = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const cenas = D.map((d, i) => {
    const el = document.createElement("article");
    el.className = "cena " + (d.g === "ela" ? "clara" : "escura");
    el.style.setProperty("--luz", d.luz);
    if (d.fim) el.style.setProperty("--fim", d.fim);
    el.style.setProperty("--tam", Math.min(19, 100 / d.marca.length) + "vw");
    el.innerHTML = `
      <span class="marca-fundo" aria-hidden="true">${d.marca}</span>
      <div class="info">
        <p class="para">Para ${d.g}</p><h2>${d.nome}</h2><p class="tipo">${d.tipo}</p>
        <a class="botao" href="${d.link}" target="_blank" rel="sponsored nofollow noopener">Ver na Amazon <b>→</b></a>
      </div>
      <div class="peca"><div class="entra">
        <div class="flutua"><div class="base">
          <img class="produto" src="img/destaques/${d.img}.webp" alt="${d.nome}">
          <img class="reflexo" src="img/destaques/${d.img}.webp" alt="">
        </div></div>
        <div class="sombra"></div>
      </div></div>`;
    palco.appendChild(el);
    return el;
  });

  const po = document.createElement("canvas"); po.className = "po"; palco.appendChild(po);
  const ctl = document.createElement("div"); ctl.className = "controles";
  ctl.innerHTML = `<button type="button" class="seta" data-p="-1" aria-label="Produto anterior">‹</button>
    <div class="pontos">${D.map((d, i) => `<button type="button" data-i="${i}" aria-label="${d.nome}"></button>`).join("")}</div>
    <button type="button" class="seta" data-p="1" aria-label="Próximo produto">›</button>`;
  palco.appendChild(ctl);

  let atual = 0, relogio, visivel = true;
  const ir = (n) => {
    atual = (n + D.length) % D.length;
    cenas.forEach((c, i) => { c.classList.toggle("ativa", i === atual); c.inert = i !== atual; });
    ctl.querySelectorAll("[data-i]").forEach((b, i) => b.setAttribute("aria-current", i === atual));
    palco.classList.toggle("claro", D[atual].g === "ela");
    agendar();
  };
  const agendar = () => { clearTimeout(relogio); if (!calmo && visivel) relogio = setTimeout(() => ir(atual + 1), 5500); };

  ctl.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    ir(b.dataset.i !== undefined ? +b.dataset.i : atual + +b.dataset.p);
  });

  // deslizar com o dedo
  let x0 = null, y0 = 0;
  palco.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, {passive:true});
  palco.addEventListener("touchend", (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) ir(atual + (dx < 0 ? 1 : -1));
  }, {passive:true});

  // produto acompanha o mouse e cresce um pouco ao rolar a página
  if (!calmo) {
    palco.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      const r = palco.getBoundingClientRect(), p = cenas[atual].querySelector(".peca");
      p.style.setProperty("--px", ((e.clientX - r.left) / r.width - .5) * 26 + "px");
      p.style.setProperty("--py", ((e.clientY - r.top) / r.height - .5) * 16 + "px");
    });
    addEventListener("scroll", () => {
      const k = Math.min(1, scrollY / palco.offsetHeight);
      palco.style.setProperty("--esc", 1 + k * .14);
    }, {passive:true});
  }

  // partículas de luz
  const ctx = po.getContext("2d"); let L = 0, A = 0, graos = [], quadro;
  const medir = () => {
    const r = devicePixelRatio > 1 ? 2 : 1; L = palco.clientWidth; A = palco.clientHeight;
    po.width = L * r; po.height = A * r; ctx.setTransform(r, 0, 0, r, 0, 0);
    graos = Array.from({length: L < 760 ? 22 : 46}, () => ({x: Math.random() * L, y: Math.random() * A, s: Math.random() * 1.8 + .4, v: Math.random() * .28 + .08, f: Math.random() * 6.3}));
  };
  const desenhar = (t) => {
    ctx.clearRect(0, 0, L, A);
    ctx.fillStyle = D[atual].g === "ela" ? "#ffffff" : "#f3ead8";
    for (const g of graos) {
      g.y -= g.v; if (g.y < -4) { g.y = A + 4; g.x = Math.random() * L; }
      ctx.globalAlpha = .18 + .32 * Math.abs(Math.sin(t / 1400 + g.f));
      ctx.beginPath(); ctx.arc(g.x + Math.sin(t / 2400 + g.f) * 9, g.y, g.s, 0, 6.3); ctx.fill();
    }
    quadro = requestAnimationFrame(desenhar);
  };
  addEventListener("resize", medir); medir();

  // para tudo quando a vitrine sai da tela
  new IntersectionObserver(([e]) => {
    visivel = e.isIntersecting; cancelAnimationFrame(quadro);
    if (visivel && !calmo) quadro = requestAnimationFrame(desenhar);
    agendar();
  }).observe(palco);

  const topo = document.querySelector(".topo");
  const altura = () => document.documentElement.style.setProperty("--alt-topo", topo.offsetHeight + "px");
  addEventListener("resize", altura); altura();
  requestAnimationFrame(() => ir(0));
})();
