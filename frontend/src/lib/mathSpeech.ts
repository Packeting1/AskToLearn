/**
 * 把 LaTeX 公式转成能念出来的中文。
 *
 * TTS 直接念 `\frac{a}{b}` 会变成一串乱码，所以这里按扫读（不是排版）的顺序换成口语：
 * 分式读作"b 分之 a"，上下标读作"的平方""下标 0"，求和/积分带上范围。
 * 认不出来的命令直接丢掉——宁可少念，也不要把反斜杠念出来。
 */
const GREEK: Record<string, string> = {
  alpha: "阿尔法",
  beta: "贝塔",
  gamma: "伽马",
  delta: "德尔塔",
  epsilon: "伊普西龙",
  varepsilon: "伊普西龙",
  zeta: "泽塔",
  eta: "伊塔",
  theta: "西塔",
  vartheta: "西塔",
  iota: "约塔",
  kappa: "卡帕",
  lambda: "拉姆达",
  mu: "缪",
  nu: "纽",
  xi: "克西",
  pi: "派",
  rho: "柔",
  sigma: "西格玛",
  tau: "陶",
  upsilon: "宇普西龙",
  phi: "斐",
  varphi: "斐",
  chi: "卡伊",
  psi: "普西",
  omega: "欧米伽",
  Gamma: "大写的伽马",
  Delta: "大写的德尔塔",
  Theta: "大写的西塔",
  Lambda: "大写的拉姆达",
  Xi: "大写的克西",
  Pi: "大写的派",
  Sigma: "大写的西格玛",
  Phi: "大写的斐",
  Psi: "大写的普西",
  Omega: "大写的欧米伽",
};

const WORDS: Record<string, string> = {
  times: " 乘 ",
  cdot: " 乘 ",
  div: " 除以 ",
  pm: " 正负 ",
  mp: " 负正 ",
  le: " 小于等于 ",
  leq: " 小于等于 ",
  leqslant: " 小于等于 ",
  ge: " 大于等于 ",
  geq: " 大于等于 ",
  geqslant: " 大于等于 ",
  ne: " 不等于 ",
  neq: " 不等于 ",
  approx: " 约等于 ",
  equiv: " 恒等于 ",
  sim: " 相似于 ",
  propto: " 正比于 ",
  ll: " 远小于 ",
  gg: " 远大于 ",
  to: " 趋于 ",
  rightarrow: " 趋于 ",
  leftarrow: " 趋近于 ",
  Rightarrow: " 推出 ",
  Leftrightarrow: " 等价于 ",
  iff: " 等价于 ",
  implies: " 推出 ",
  in: " 属于 ",
  notin: " 不属于 ",
  subset: " 包含于 ",
  subseteq: " 包含于 ",
  supset: " 包含 ",
  supseteq: " 包含 ",
  cup: " 并 ",
  cap: " 交 ",
  emptyset: " 空集 ",
  varnothing: " 空集 ",
  forall: " 任意 ",
  exists: " 存在 ",
  therefore: " 所以 ",
  because: " 因为 ",
  perp: " 垂直于 ",
  parallel: " 平行于 ",
  angle: " 角 ",
  triangle: " 三角形 ",
  circ: " 度 ",
  degree: " 度 ",
  partial: "偏导",
  nabla: "梯度",
  infty: " 无穷 ",
  cdots: " 省略号 ",
  ldots: " 省略号 ",
  dots: " 省略号 ",
  vdots: " 省略号 ",
  ddots: " 省略号 ",
  max: "最大值",
  min: "最小值",
  det: "行列式",
  ln: "ln",
  log: "log",
  lg: "lg",
  sin: "sin",
  cos: "cos",
  tan: "tan",
  cot: "cot",
  sec: "sec",
  csc: "csc",
  arcsin: "arcsin",
  arccos: "arccos",
  arctan: "arctan",
  exp: "e 的",
  limsup: "上极限",
  liminf: "下极限",
  quad: " ",
  qquad: " ",
  hspace: " ",
  vspace: " ",
  displaystyle: "",
  textstyle: "",
  scriptstyle: "",
  limits: "",
  nolimits: "",
  big: "",
  Big: "",
  bigg: "",
  Bigg: "",
  bigl: "",
  bigr: "",
  Bigl: "",
  Bigr: "",
  lvert: "",
  rvert: "",
  vert: "",
  langle: " 左尖括号 ",
  rangle: " 右尖括号 ",
};

const SYMBOLS: Record<string, string> = {
  ",": " ",
  ";": " ",
  ":": " ",
  "!": " ",
  " ": " ",
  "\\": "；",
  "{": "左花括号 ",
  "}": " 右花括号",
  "%": "百分号",
  "&": "",
  "#": "",
  "_": "下标",
  "|": "，",
};

const PLAIN: Record<string, string> = {
  "+": " 加 ",
  "-": " 减 ",
  "=": " 等于 ",
  "<": " 小于 ",
  ">": " 大于 ",
  "(": "",
  ")": "",
  "[": "",
  "]": "",
  ",": "，",
  ";": "；",
  ":": " 比 ",
  "!": " 阶乘 ",
  "|": "，",
  "%": "百分号",
  "&": "",
  "~": " ",
  "'": " 一撇 ",
  "?": "？",
  ".": "点",
};

const INTEGRALS: Record<string, string> = {
  int: "积分",
  iint: "二重积分",
  iiint: "三重积分",
  oint: "环路积分",
};

const ENVIRONMENTS: Record<string, string> = {
  matrix: "矩阵",
  pmatrix: "矩阵",
  bmatrix: "矩阵",
  Bmatrix: "矩阵",
  vmatrix: "行列式",
  Vmatrix: "行列式",
  array: "矩阵",
  cases: "分段函数",
  aligned: "方程组",
  gathered: "方程组",
  align: "方程组",
  split: "方程组",
};

const TEXT_COMMANDS = new Set([
  "text",
  "textrm",
  "textnormal",
  "textbf",
  "textit",
  "mathrm",
  "mathbf",
  "mathit",
  "mathsf",
  "mathtt",
  "mathbb",
  "mathcal",
  "mathfrak",
  "operatorname",
  "mbox",
]);

class Reader {
  i = 0;

  constructor(private readonly tex: string) {}

  /** 一直读到结尾；`stop` 为 true 时读到配对的 `}` 就停下。 */
  render(stop = false): string {
    const out: string[] = [];
    while (this.i < this.tex.length) {
      const char = this.tex[this.i];
      if (char === "}") {
        this.i += 1;
        if (stop) break;
        continue;
      }
      if (char === "{") {
        this.i += 1;
        out.push(this.render(true));
        continue;
      }
      if (char === "\\") {
        out.push(this.command());
        continue;
      }
      if (char === "^" || char === "_") {
        out.push(this.script());
        continue;
      }
      this.i += 1;
      out.push(PLAIN[char] ?? char);
    }
    return out.join("");
  }

  /** 读一个参数：`{...}` 或单个记号。 */
  private group(): string {
    this.skipSpaces();
    if (this.i >= this.tex.length) return "";
    const char = this.tex[this.i];
    if (char === "{") {
      this.i += 1;
      return this.render(true);
    }
    if (char === "\\") return this.command();
    this.i += 1;
    return PLAIN[char] ?? char;
  }

  /** 读原样内容，不做公式转换（用于 `\text{...}`）。 */
  private rawGroup(): string {
    this.skipSpaces();
    if (this.tex[this.i] !== "{") return this.group();
    const start = this.i + 1;
    let depth = 1;
    this.i += 1;
    while (this.i < this.tex.length && depth > 0) {
      const char = this.tex[this.i];
      if (char === "{") depth += 1;
      else if (char === "}") depth -= 1;
      this.i += 1;
    }
    return this.tex.slice(start, Math.max(start, this.i - 1));
  }

  /** `\sqrt[3]{x}` 里的次数。 */
  private bracketGroup(): string {
    this.skipSpaces();
    if (this.tex[this.i] !== "[") return "";
    const end = this.tex.indexOf("]", this.i + 1);
    if (end < 0) return "";
    const inner = this.tex.slice(this.i + 1, end);
    this.i = end + 1;
    return new Reader(inner).render().trim();
  }

  private script(): string {
    const kind = this.tex[this.i];
    this.i += 1;
    this.skipSpaces();
    if (this.tex.startsWith("\\circ", this.i)) {
      this.i += "\\circ".length;
      return "度";
    }
    const value = this.group().trim();
    if (!value) return "";
    if (kind === "_") return ` 下标 ${value}`;
    if (value === "2") return " 的平方";
    if (value === "3") return " 的立方";
    return ` 的 ${value} 次方`;
  }

  private skipSpaces(): void {
    while (this.tex[this.i] === " ") this.i += 1;
  }

  private command(): string {
    this.i += 1; // 反斜杠
    if (this.i >= this.tex.length) return "";
    const char = this.tex[this.i];
    if (!/[a-zA-Z]/.test(char)) {
      this.i += 1;
      return SYMBOLS[char] ?? "";
    }
    const start = this.i;
    while (this.i < this.tex.length && /[a-zA-Z]/.test(this.tex[this.i])) this.i += 1;
    const name = this.tex.slice(start, this.i);
    return this.named(name);
  }

  private named(name: string): string {
    if (name === "frac" || name === "dfrac" || name === "tfrac" || name === "cfrac") {
      const top = this.group().trim();
      const bottom = this.group().trim();
      const derivativeTop = top.replace(/^偏导\s*/, "");
      const derivativeBottom = bottom.replace(/^偏导\s*/, "");
      if (derivativeTop !== top && derivativeBottom !== bottom) {
        return `${derivativeTop} 对 ${derivativeBottom} 的偏导`;
      }
      return `${bottom} 分之 ${top}`;
    }
    if (name === "sqrt") {
      const index = this.bracketGroup();
      const value = this.group().trim();
      return index ? `${value} 的 ${index} 次方根` : `根号 ${value}`;
    }
    if (TEXT_COMMANDS.has(name)) return this.rawGroup();
    if (name === "overline" || name === "bar") return `${this.group().trim()} 上面有一横`;
    if (name === "vec") return `向量 ${this.group().trim()}`;
    if (name === "hat") return `${this.group().trim()} 帽`;
    if (name === "dot") return `${this.group().trim()} 一点`;
    if (name === "ddot") return `${this.group().trim()} 两点`;
    if (name === "left" || name === "right") return this.delimiter(name);
    if (name === "begin") return this.environment();
    if (name === "end") {
      this.rawGroup();
      return "";
    }
    if (name === "sum" || name === "prod" || name === "bigcup" || name === "bigcap") {
      return this.bigOperator(name);
    }
    if (name in INTEGRALS) return this.integral(name);
    if (name === "lim") return this.limit();
    return GREEK[name] ?? WORDS[name] ?? "";
  }

  private delimiter(name: "left" | "right"): string {
    this.skipSpaces();
    if (this.tex[this.i] === "\\") {
      this.command();
      return "";
    }
    const char = this.tex[this.i] ?? "";
    this.i += 1;
    if (name === "left" && char === "|") {
      // \left| ... \right| 读作"… 的绝对值"
      const end = this.tex.indexOf("\\right|", this.i);
      if (end < 0) return "";
      const inner = this.tex.slice(this.i, end);
      this.i = end + "\\right|".length;
      const spoken = new Reader(inner).render().trim();
      return spoken ? `${spoken} 的绝对值` : "";
    }
    return "";
  }

  private environment(): string {
    const name = this.rawGroup().trim();
    const closing = `\\end{${name}}`;
    const end = this.tex.indexOf(closing, this.i);
    this.i = end < 0 ? this.tex.length : end + closing.length;
    const word = ENVIRONMENTS[name];
    return word ? ` ${word} ` : "";
  }

  private scripts(): { sub?: string; sup?: string } {
    const result: { sub?: string; sup?: string } = {};
    for (let round = 0; round < 2; round++) {
      const saved = this.i;
      this.skipSpaces();
      const char = this.tex[this.i];
      if (char !== "_" && char !== "^") {
        // 后面不是上下标时不要吃掉空格，否则"极限"会和下一个式子粘在一起。
        this.i = saved;
        break;
      }
      this.i += 1;
      const value = this.group().trim();
      if (!value) continue;
      if (char === "_") result.sub = value;
      else result.sup = value;
    }
    return result;
  }

  private bigOperator(name: string): string {
    const { sub, sup } = this.scripts();
    const word = name === "sum" ? "求和" : name === "prod" ? "连乘" : name === "bigcup" ? "并集" : "交集";
    if (sub && sup) return `从 ${sub} 到 ${sup} ${word}`;
    if (sub) return `${sub} ${word}`;
    return word;
  }

  private integral(name: string): string {
    const { sub, sup } = this.scripts();
    const word = INTEGRALS[name];
    if (sub && sup) return `从 ${sub} 到 ${sup} ${word}`;
    return word;
  }

  private limit(): string {
    const { sub } = this.scripts();
    return sub ? `当 ${sub} 时，极限` : "极限";
  }
}

/** 一段 TeX 转成可以朗读的中文；认不出内容时返回空串。 */
export function texToSpeech(tex: string): string {
  return new Reader(tex)
    .render()
    .replace(/\s+/g, " ")
    .replace(/\s+([，；。！？、])/g, "$1")
    .trim();
}
