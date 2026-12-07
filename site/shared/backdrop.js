/*
 * Iris — fond irisé en WebGL : une « soie » liquide, éclairée comme un tissu nacré, dont les reflets
 * parcourent la palette (violet → indigo → ardoise → acier → givre). Remplace les taches CSS
 * (.bd-blob) quand WebGL est disponible ; sinon on garde simplement les taches CSS.
 *
 *   IrisBackdrop.mountAll();        // monte le shader dans chaque  <div class="bd" data-gl>
 *   IrisBackdrop.pulse(0.5);        // petit « battement » (changement de ligne de paroles)
 *
 * Les couleurs sont lues dans les variables CSS --violet, --indigo, --slate, --steel et --frost
 * (shared/tokens.css), donc la palette reste définie à un seul endroit.
 * Rien n'est dessiné quand l'élément est hors écran ou l'onglet masqué ; avec « réduire les
 * animations », on peint une seule image fixe.
 */
(function (root) {
  'use strict';

  const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';

  const FRAG = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH',
    'precision highp float;',
    '#else',
    'precision mediump float;',
    '#endif',
    'uniform vec2 uRes;',
    'uniform float uTime;',
    'uniform float uPulse;',
    'uniform vec3 uC0;uniform vec3 uC1;uniform vec3 uC2;uniform vec3 uC3;uniform vec3 uC4;',

    'float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}',
    'float noise(vec2 p){',
    '  vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);',
    '  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);',
    '}',
    'float fbm(vec2 p){',
    '  float v=0.,a=.5;mat2 m=mat2(1.6,1.2,-1.2,1.6);',
    '  for(int i=0;i<3;i++){v+=a*noise(p);p=m*p;a*=.5;}',
    '  return v/.875;',
    '}',
    // Relief : trois couches de bruit qui se déforment les unes les autres (domain warping).
    'float height(vec2 p,float t){',
    '  vec2 q=vec2(fbm(p+vec2(0.,t*.05)),fbm(p+vec2(5.2,1.3)-vec2(t*.04,0.)));',
    '  vec2 r=vec2(fbm(p+2.2*q+vec2(1.7,9.2)+t*.07),fbm(p+2.2*q+vec2(8.3,2.8)-t*.06));',
    '  return fbm(p+2.4*r);',
    '}',
    // Rampe de la palette, bouclée en miroir (pas de couture).
    'vec3 ramp(float x){',
    '  float w=abs(fract(x)*2.-1.)*4.;',
    '  vec3 c=mix(uC0,uC1,smoothstep(0.,1.,w));',
    '  c=mix(c,uC2,smoothstep(1.,2.,w));',
    '  c=mix(c,uC3,smoothstep(2.,3.,w));',
    '  return mix(c,uC4,smoothstep(3.,4.,w));',
    '}',

    'void main(){',
    '  vec2 uv=gl_FragCoord.xy/uRes;',
    '  vec2 p=(uv-.5)*vec2(uRes.x/uRes.y,1.)*1.35;',
    '  float t=uTime;',
    '  float e=.03;',
    '  float h=height(p,t);',
    '  float hx=height(p+vec2(e,0.),t);',
    '  float hy=height(p+vec2(0.,e),t);',
    '  vec3 n=normalize(vec3((h-hx)/e*.3,(h-hy)/e*.3,1.));',
    '  vec3 L=normalize(vec3(-.45,.55,.7));',
    '  float diff=clamp(dot(n,L)*.5+.5,0.,1.);',
    '  float spec=pow(clamp(dot(reflect(-L,n),vec3(0.,0.,1.)),0.,1.),14.);',
    // Iridescence : la teinte dépend de la hauteur ET de l\'inclinaison de la surface (film mince).
    '  float tilt=1.-n.z;',
    '  float phase=h*1.5+tilt*3.2+uv.y*.2+t*.012+uPulse*.08;',
    '  vec3 film=ramp(phase);',
    '  float body=smoothstep(.22,.8,h);',
    '  vec3 base=mix(uC0*.3,uC1*.32,uv.y);',
    '  vec3 col=mix(base,film*.74,.42+.5*body);',
    '  col*=.6+.5*diff;',
    '  col+=uC4*spec*.13;',
    '  col+=uC3*uPulse*.1*body;',
    '  float vig=1.-.55*dot(uv-.5,uv-.5)*2.;',
    '  col*=clamp(vig,0.,1.);',
    '  col+=(hash(gl_FragCoord.xy+fract(t))-.5)/200.;',   // grain léger : supprime les bandes de dégradé
    '  gl_FragColor=vec4(col,1.);',
    '}',
  ].join('\n');

  // Variante « aura » : fond presque uni, quelques grands halos de couleur qui dérivent et battent.
  // Plus sobre que la soie : c'est le décor du mode « mot par mot ».
  const FRAG_AURA = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH',
    'precision highp float;',
    '#else',
    'precision mediump float;',
    '#endif',
    'uniform vec2 uRes;uniform float uTime;uniform float uPulse;',
    'uniform vec3 uC0;uniform vec3 uC1;uniform vec3 uC2;uniform vec3 uC3;uniform vec3 uC4;',
    'float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}',
    'void main(){',
    '  vec2 uv=gl_FragCoord.xy/uRes;',
    '  vec2 p=uv-.5;p.x*=uRes.x/uRes.y;',
    '  float t=uTime*.09;',
    '  vec2 a=vec2(sin(t*1.1)*.62,cos(t*.8)*.32);',
    '  vec2 b=vec2(cos(t*.9+2.)*.66,sin(t*1.2+1.)*.36);',
    '  vec2 c=vec2(sin(t*.7+4.)*.42,cos(t*1.05+3.)*.45);',
    '  float ga=exp(-dot(p-a,p-a)*2.6);',
    '  float gb=exp(-dot(p-b,p-b)*3.4);',
    '  float gc=exp(-dot(p-c,p-c)*4.2);',
    '  vec3 col=mix(uC0*.42,uC1*.58,uv.y*.7+.15);',      // fond profond, un peu plus clair en haut
    '  col+=uC1*ga*.5+uC3*gb*.3+uC2*gc*.42;',
    '  col+=uC3*uPulse*.1*(ga+gb);',                       // petit battement à chaque nouveau mot
    '  col*=1.-.5*dot(uv-.5,uv-.5)*2.;',
    '  col+=(hash(gl_FragCoord.xy+fract(uTime))-.5)/200.;',
    '  gl_FragColor=vec4(col,1.);',
    '}',
  ].join('\n');

  const FALLBACK = { '--violet': '#443d73', '--indigo': '#494991', '--slate': '#5c749f', '--steel': '#8299bb', '--frost': '#dae1ec' };
  const NAMES = ['--violet', '--indigo', '--slate', '--steel', '--frost'];

  const reduceMotion = () => !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
    const v = parseInt((m ? m[1] : '000000'), 16);
    return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
  }

  function palette() {
    const cs = root.getComputedStyle(document.documentElement);
    return NAMES.map((n) => hexToRgb(cs.getPropertyValue(n) || FALLBACK[n]));
  }

  function compile(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error(log || 'shader');
    }
    return sh;
  }

  // ---- Boucle partagée par toutes les instances ------------------------------------------------

  // Le fond évolue lentement : 30 images/s suffisent et laissent la moitié du GPU (et du thread
  // principal) au texte, qui, lui, tourne à la fréquence de l'écran.
  let STEP = 1 / 32;
  let quality = 1; // 1 = normal, 0.6 = économe (moins de pixels, 20 images/s)

  const instances = new Set();
  let lastPalette = null;
  let raf = 0;
  let last = 0;

  function loop(now) {
    raf = 0;
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    let running = false;
    for (const inst of instances) {
      if (inst.live()) {
        inst.acc += dt;
        if (inst.acc >= STEP) {
          inst.draw(inst.acc);
          inst.acc = 0;
        }
        running = true;
      }
    }
    if (running) raf = requestAnimationFrame(loop);
  }

  function kick() {
    if (!raf && !document.hidden) {
      last = performance.now();
      raf = requestAnimationFrame(loop);
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', kick);
  }

  // ---- Une instance = un canvas WebGL dans un conteneur .bd ------------------------------------

  class Backdrop {
    constructor(host) {
      this.host = host;
      this.visible = true;
      this.time = 8 + Math.random() * 40; // départ différent à chaque ouverture
      this.pulseV = 0;
      this.acc = 0;
      this.pal = lastPalette;
      this.kind = host.getAttribute('data-gl') === 'aura' ? 'aura' : 'silk';
      this.still = reduceMotion();
      this.dead = false;

      const canvas = document.createElement('canvas');
      canvas.className = 'bd-gl';
      canvas.setAttribute('aria-hidden', 'true');
      host.insertBefore(canvas, host.firstChild);
      this.canvas = canvas;

      const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power', preserveDrawingBuffer: false });
      if (!gl) throw new Error('webgl indisponible');
      this.gl = gl;
      this._init();

      canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.dead = true; });
      canvas.addEventListener('webglcontextrestored', () => {
        try { this._init(); this.dead = false; this._resize(); this.draw(0); kick(); } catch (_) { this._fail(); }
      });

      if (typeof ResizeObserver === 'function') {
        this._ro = new ResizeObserver(() => { this._resize(); if (this.still) this.draw(0); });
        this._ro.observe(host);
      }
      if (typeof IntersectionObserver === 'function') {
        this._io = new IntersectionObserver(([entry]) => {
          this.visible = entry.isIntersecting;
          if (this.visible) kick();
        });
        this._io.observe(host);
      }

      this._resize();
      this.draw(0);
      host.classList.add('bd--gl');
      instances.add(this);
      if (!this.still) kick();
    }

    _init() {
      const gl = this.gl;
      const prog = gl.createProgram();
      gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, this.kind === 'aura' ? FRAG_AURA : FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
      gl.useProgram(prog);

      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); // un triangle plein écran
      const loc = gl.getAttribLocation(prog, 'a');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

      this.u = {
        res: gl.getUniformLocation(prog, 'uRes'),
        time: gl.getUniformLocation(prog, 'uTime'),
        pulse: gl.getUniformLocation(prog, 'uPulse'),
      };
      this.prog = prog;
      this.setPalette(this.pal || palette());
    }

    /** 'silk' (soie nacrée) ou 'aura' (halos de couleur, plus sobre). */
    setKind(kind) {
      const k = kind === 'aura' ? 'aura' : 'silk';
      if (k === this.kind || this.dead) return;
      this.kind = k;
      this.host.setAttribute('data-gl', k);
      try { this._init(); this.draw(0); } catch (_) { this._fail(); }
    }

    /** pal : cinq couleurs [r, g, b] (0–1), de la plus sombre à la plus claire. */
    setPalette(pal) {
      this.pal = pal;
      if (this.dead || !this.prog) return;
      const gl = this.gl;
      gl.useProgram(this.prog);
      pal.forEach((c, i) => gl.uniform3f(gl.getUniformLocation(this.prog, 'uC' + i), c[0], c[1], c[2]));
      this.dirty = true;
    }

    _resize() {
      const w = this.host.clientWidth;
      const h = this.host.clientHeight;
      if (!w || !h) return;
      // On peint en basse résolution : le décor est doux, le navigateur l'agrandit sans effort.
      let scale = Math.min(root.devicePixelRatio || 1, 1.5) * 0.45 * quality;
      const maxPx = 700000;
      if (w * h * scale * scale > maxPx) scale = Math.sqrt(maxPx / (w * h));
      const cw = Math.max(2, Math.round(w * scale));
      const ch = Math.max(2, Math.round(h * scale));
      if (this.canvas.width !== cw || this.canvas.height !== ch) {
        this.canvas.width = cw;
        this.canvas.height = ch;
        this.gl.viewport(0, 0, cw, ch);
      }
    }

    live() {
      return !this.dead && !this.still && this.visible && this.host.isConnected;
    }

    pulse(amount) {
      this.pulseV = Math.min(1, this.pulseV + amount);
    }

    draw(dt) {
      if (this.dead) return;
      this.dirty = false;
      const gl = this.gl;
      this.pulseV *= Math.exp(-dt * 1.7);
      this.time += dt * (1 + this.pulseV * 1.6);
      gl.uniform2f(this.u.res, this.canvas.width, this.canvas.height);
      gl.uniform1f(this.u.time, this.time);
      gl.uniform1f(this.u.pulse, this.pulseV);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    _fail() {
      this.dead = true;
      this.host.classList.remove('bd--gl');
      instances.delete(this);
    }

    destroy() {
      instances.delete(this);
      if (this._ro) this._ro.disconnect();
      if (this._io) this._io.disconnect();
      this.canvas.remove();
      this.host.classList.remove('bd--gl');
    }
  }

  const api = {
    /** Mode économe : fond moins résolu et rafraîchi moins souvent (appelé quand l'écran peine). */
    setQuality(lite) {
      quality = lite ? 0.6 : 1;
      STEP = lite ? 1 / 20 : 1 / 32;
      for (const inst of instances) inst._resize();
    },

    /** Monte le fond sur un conteneur ; renvoie null (et laisse les taches CSS) si WebGL échoue. */
    mount(host) {
      try {
        return new Backdrop(host);
      } catch (_) {
        const c = host.querySelector('.bd-gl');
        if (c) c.remove();
        return null;
      }
    },
    mountAll(selector) {
      return Array.from(document.querySelectorAll(selector || '.bd[data-gl]'))
        .map((el) => api.mount(el))
        .filter(Boolean);
    },
    pulse(amount) {
      for (const inst of instances) inst.pulse(amount == null ? 0.5 : amount);
    },
    /** Change le décor de tous les fonds : 'silk' ou 'aura'. */
    setKind(kind) {
      for (const inst of instances) inst.setKind(kind);
    },
    /** Change les couleurs de tous les fonds (utilisé par IrisTheme pendant la transition). */
    setPalette(pal) {
      lastPalette = pal;
      for (const inst of instances) {
        inst.setPalette(pal);
        if (inst.still) inst.draw(0); // image fixe : on la repeint avec les nouvelles couleurs
      }
    },
  };

  root.IrisBackdrop = api;
})(typeof self !== 'undefined' ? self : globalThis);
