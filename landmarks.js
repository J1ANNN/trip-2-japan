/* ==========================================================================
   Trip to Japan — Brand Logo Marks & Japan City / Tokyo Area Landmarks
   Washi & Sumi editorial line art (viewBox 0 0 140 172, grounded at y=170)
   ========================================================================== */

(function () {
  function escapeSvgText(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function firstVisibleChar(text) {
    const cleaned = String(text || "").trim();
    if (!cleaned) return "旅";
    const chars = Array.from(cleaned);
    return chars[0] || "旅";
  }

  const BRAND_ICONS = [
    {
      id: "dot",
      name: "日の丸圓點",
      desc: "經典朱紅圓點",
      render() {
        return `<svg class="brand-mark-svg is-dot" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6.6" fill="currentColor" /></svg>`;
      }
    },
    {
      id: "torii",
      name: "朱漆鳥居",
      desc: "神社鳥居線稿",
      render() {
        return `<svg class="brand-mark-svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7.2 Q12 9.4 21 7.2" stroke-width="2.1" /><path d="M5.2 11.6 H18.8" /><path d="M7.6 8.4 L6.9 20.5" /><path d="M16.4 8.4 L17.1 20.5" /><path d="M12 8.5 V11.6" /></svg>`;
      }
    },
    {
      id: "hanko",
      name: "落款朱印",
      desc: "手帳朱印落款",
      render(char) {
        const glyph = escapeSvgText(firstVisibleChar(char));
        return `<svg class="brand-mark-svg is-hanko" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="2.5" width="19" height="19" rx="3.8" fill="currentColor" /><text x="12" y="15.9" text-anchor="middle" font-size="12.2" font-weight="600" class="brand-hanko-glyph">${glyph}</text></svg>`;
      }
    },
    {
      id: "sakura",
      name: "和紋櫻花",
      desc: "五瓣家紋櫻花",
      render() {
        const petals = [0, 72, 144, 216, 288]
          .map(
            (a) =>
              `<path d="M0 -1.8 C-2.2 -4.2 -3.1 -7.6 -1.4 -9.3 L0 -7.6 L1.4 -9.3 C3.1 -7.6 2.2 -4.2 0 -1.8 Z" transform="rotate(${a})" />`
          )
          .join("");
        return `<svg class="brand-mark-svg" width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><g transform="translate(12,12)">${petals}</g></svg>`;
      }
    },
    {
      id: "lantern",
      name: "祭典提燈",
      desc: "老街和風提燈",
      render() {
        return `<svg class="brand-mark-svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.4 V4.6 M9 4.6 H15" /><ellipse cx="12" cy="12" rx="5.8" ry="7.2" /><path d="M6.5 9.6 Q12 10.9 17.5 9.6 M6.5 14.4 Q12 15.7 17.5 14.4" stroke-width="1.35" /><path d="M9 19.2 H15 M12 19.2 V21.6" /></svg>`;
      }
    },
    {
      id: "plane",
      name: "啟程紙飛機",
      desc: "輕快出發意象",
      render() {
        return `<svg class="brand-mark-svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11.8 L20.5 4.2 L15.4 19.8 L11.2 14.2 Z" /><path d="M11.2 14.2 L20.5 4.2" /><path d="M11.2 14.2 V18.2 L13.7 16" /></svg>`;
      }
    }
  ];

  const LANDMARKS = [
    // ---------- Japan 10 Major Cities ----------
    {
      id: "tokyo-tower",
      cityId: "tokyo",
      city: "東京都",
      name: "東京・經典",
      subtitle: "東京鐵塔 × 富士山",
      badge: "經典",
      group: "city",
      isTokyo: true,
      ariaLabel: "富士山與東京鐵塔",
      svg: `
        <g class="lm-bg lm-fuji">
          <path d="M2 170 L48 118 Q54 112 60 114 Q66 110 72 113 Q78 112 82 118 L128 170" />
          <path d="M48 118 L54 127 L60 121 L66 129 L72 121 L77 127 L82 118" />
        </g>
        <g class="lm-fg lm-tower">
          <path d="M80 170 C 89 140 96 92 98 42 L99 14" />
          <path d="M120 170 C 111 140 104 92 102 42 L101 14" />
          <path d="M100 14 V1" />
          <path d="M85 170 Q100 152 115 170" />
          <path d="M84 152 H116 M88 134 H112 M95 96 H105 M97 78 H103 M98.5 30 H101.5" />
          <path d="M84 152 L112 134 M116 152 L88 134 M91 112 L105 96 M109 112 L95 96 M95.5 96 L103 78 M104.5 96 L97 78" />
          <rect x="87" y="110" width="26" height="6" rx="1" class="lm-fill lm-deck" />
          <rect x="95" y="56" width="10" height="5" rx="1" class="lm-fill lm-deck" />
        </g>`
    },
    {
      id: "osaka",
      cityId: "osaka",
      city: "大阪市",
      name: "大阪市",
      subtitle: "道頓堀跑跑人 × 戎橋",
      badge: "關西",
      group: "city",
      isTokyo: false,
      ariaLabel: "大阪道頓堀跑跑人與戎橋",
      svg: `
        <g class="lm-bg">
          <rect x="8" y="64" width="16" height="58" rx="1.5" />
          <path d="M12 76 H20 M12 86 H20 M12 96 H20 M12 106 H20" />
          <rect x="28" y="48" width="18" height="74" rx="1.5" />
          <path d="M32 62 H42 M32 74 H42 M32 86 H42 M32 98 H42" />
          <path d="M2 152 Q52 138 102 152" />
          <path d="M2 158 Q52 146 102 158" />
          <path d="M18 150 V155 M36 146 V151 M54 145 V150 M72 146 V151" />
          <path d="M4 166 Q26 161 48 166 T92 166 T134 166" />
          <path d="M18 171 Q44 168 70 171 T120 171" />
        </g>
        <g class="lm-fg">
          <path d="M62 24 H122" />
          <rect x="54" y="28" width="76" height="114" rx="4" class="lm-fill" />
          <path d="M66 142 V158 M118 142 V158" />
          <path d="M58 128 Q92 117 126 128" />
          <path d="M58 135 Q92 126 126 135" />
          <path d="M58 84 H78 M106 84 H126" />
          <circle cx="92" cy="52" r="6.2" />
          <path d="M86 67 L73 54 L67 40 L72 37 L78 49 L87 61 H97 L106 49 L112 37 L117 40 L111 54 L98 67 L97 86 L102 93 L92 91 L82 93 L87 86 Z" />
          <path d="M83 93 L74 105 L80 122 L85 120 L81 107 L90 94" />
          <path d="M95 92 L106 105 L116 113 L119 108 L110 101 L101 92" />
        </g>`
    },
    {
      id: "kyoto",
      cityId: "kyoto",
      city: "京都市",
      name: "京都市",
      subtitle: "清水寺舞台 × 產寧坂",
      badge: "關西",
      group: "city",
      isTokyo: false,
      ariaLabel: "京都清水寺舞台與產寧坂石階",
      svg: `
        <g class="lm-bg">
          <path d="M2 102 Q24 82 48 94" />
          <path d="M24 114 L44 104 L56 110" />
          <path d="M28 114 V134 M38 112 V132" />
          <path d="M4 132 L24 120 L40 128" />
          <path d="M8 132 V154 M18 130 V152 M28 130 V146" />
          <path d="M8 140 H28" />
          <ellipse cx="35" cy="134" rx="2.6" ry="3.8" />
          <path d="M4 170 L50 136" />
          <path d="M20 170 L56 142" />
          <path d="M12 164 H28 M20 158 H36 M28 152 H44 M36 146 H50 M44 140 H54" />
          <path d="M4 170 H136" />
        </g>
        <g class="lm-fg">
          <path d="M74 42 H114" />
          <path d="M74 42 Q64 60 44 72 Q94 80 138 72 Q122 60 114 42" class="lm-fill" />
          <path d="M78 44 L70 59 H118 L110 44" />
          <path d="M58 76 V96 M126 76 V96 M74 77 V96 M92 78 V96 M110 77 V96" />
          <rect x="52" y="96" width="78" height="8" rx="1" class="lm-fill" />
          <path d="M64 96 V104 M78 96 V104 M92 96 V104 M106 96 V104 M118 96 V104" />
          <path d="M58 104 V156 M74 104 V166 M90 104 V170 M106 104 V170 M122 104 V170" />
          <path d="M58 120 H122 M58 138 H122 M74 154 H122" />
          <path d="M48 158 Q70 150 84 170" />
        </g>`
    },
    {
      id: "fukuoka",
      cityId: "fukuoka",
      city: "福岡市",
      name: "福岡市",
      subtitle: "福岡塔 × 海中白鳥居",
      badge: "九州",
      group: "city",
      isTokyo: false,
      ariaLabel: "福岡塔與櫻井二見浦白鳥居",
      svg: `
        <g class="lm-bg">
          <path d="M6 158 L15 138 L24 158 M58 158 L65 142 L72 158" />
          <path d="M17 143 Q41 150 63 146" />
          <path d="M4 162 Q22 156 40 162 T76 162 T112 162 T134 162" />
          <path d="M12 169 Q34 164 56 169 T104 169 T134 169" />
        </g>
        <g class="lm-fg">
          <rect x="26" y="114" width="5" height="48" class="lm-white" />
          <rect x="51" y="114" width="5" height="48" class="lm-white" />
          <rect x="20" y="122" width="42" height="4.5" rx="0.8" class="lm-white" />
          <rect x="39" y="114" width="4" height="8" class="lm-white" />
          <path d="M13 105 Q41 112 69 105 L66 113 Q41 118 16 113 Z" class="lm-white" />
          <path d="M104 6 V26" />
          <path d="M80 162 L104 26 L128 162" />
          <path d="M104 26 V162" />
          <path d="M96 64 H112 M94 74 H114" />
          <path d="M94 74 L118 98 M114 74 L90 98" />
          <path d="M90 98 L122 130 M118 98 L86 130" />
          <path d="M86 130 L127 160 M122 130 L81 160" />
          <path d="M74 162 H134" />
        </g>`
    },
    {
      id: "okinawa",
      cityId: "okinawa",
      city: "沖繩縣",
      name: "沖繩縣",
      subtitle: "首里城守禮門 × 椰影",
      badge: "沖繩",
      group: "city",
      isTokyo: false,
      ariaLabel: "沖繩首里城守禮門與椰影海浪",
      svg: `
        <g class="lm-bg">
          <path d="M26 164 Q16 126 30 88" />
          <path d="M30 88 Q12 78 4 92 M30 88 Q14 94 8 112 M30 88 Q28 68 44 74 M30 88 Q46 78 56 92 M30 88 Q42 94 46 108" />
          <path d="M4 168 Q22 162 40 168 T76 168 T112 168 T136 168" />
        </g>
        <g class="lm-fg">
          <path d="M74 74 H106" />
          <path d="M62 90 Q74 84 74 74 M118 90 Q106 84 106 74" />
          <path d="M60 90 Q90 95 120 90" />
          <path d="M46 108 Q62 104 68 96 M134 108 Q118 104 112 96" />
          <path d="M44 108 Q90 113 136 108" />
          <rect x="82" y="96" width="16" height="8" rx="1" class="lm-fill" />
          <path d="M58 110 V166 M76 111 V166 M104 111 V166 M122 110 V166" />
          <path d="M58 122 H76 M104 122 H122 M76 116 H104" />
          <path d="M52 166 H64 M70 166 H82 M98 166 H110 M116 166 H128" />
        </g>`
    },
    {
      id: "sapporo",
      cityId: "sapporo",
      city: "札幌市",
      name: "札幌市",
      subtitle: "札幌電視塔 × 雪景",
      badge: "北海道",
      group: "city",
      isTokyo: false,
      ariaLabel: "札幌電視塔與大通雪景",
      svg: `
        <g class="lm-bg">
          <path d="M24 102 L10 128 H38 Z M24 122 L8 150 H40 Z M24 150 V168" />
          <path d="M46 122 L36 144 H56 Z M46 144 V168" />
          <path d="M24 38 V54 M16 46 H32 M18 40 L30 52 M30 40 L18 52" />
          <path d="M54 24 V36 M48 30 H60 M50 26 L58 34 M58 26 L50 34" />
          <path d="M48 70 V78 M44 74 H52" />
          <path d="M126 32 V44 M120 38 H132 M122 34 L130 42 M130 34 L122 42" />
          <circle cx="14" cy="78" r="1.5" />
          <circle cx="62" cy="54" r="1.5" />
          <circle cx="132" cy="70" r="1.5" />
          <path d="M4 168 Q34 162 64 168 T136 168" />
        </g>
        <g class="lm-fg">
          <path d="M94 6 V48" />
          <path d="M89 18 H99 M87 30 H101 M90 42 H98" />
          <path d="M88 48 L84 58 M100 48 L104 58" />
          <rect x="76" y="58" width="36" height="12" rx="1.5" class="lm-fill" />
          <path d="M76 64 H112 M84 58 V70 M94 58 V70 M104 58 V70" />
          <rect x="80" y="74" width="28" height="13" rx="1.2" class="lm-fill" />
          <path d="M85 78 V83 M88 78 H91 V80.5 H88 V83 H91 M94 79.3 V79.8 M94 81.8 V82.3 M97 78 H100 V83 H97 Z M102 78 H105 V83 H102 Z" />
          <path d="M84 87 L72 152 M104 87 L116 152" />
          <path d="M82 104 H106 M78 122 H110 M75 138 H113" />
          <path d="M82 104 L110 122 M106 104 L78 122 M78 122 L113 138 M110 122 L75 138" />
          <path d="M81 152 Q94 134 107 152" />
          <rect x="64" y="152" width="60" height="16" rx="1" class="lm-fill" />
          <path d="M64 160 H124 M78 152 V168 M94 152 V168 M110 152 V168" />
        </g>`
    },
    {
      id: "nagoya",
      cityId: "nagoya",
      city: "名古屋市",
      name: "名古屋市",
      subtitle: "名古屋城金鯱 × MIRAI 塔",
      badge: "中部",
      group: "city",
      isTokyo: false,
      ariaLabel: "名古屋城雙金鯱與中部電力 MIRAI 塔",
      svg: `
        <g class="lm-bg">
          <path d="M24 22 V38" />
          <path d="M21 38 L12 150 M27 38 L36 150" />
          <path d="M16 74 H32 M14 106 H34 M16 74 L34 106 M32 74 L14 106" />
          <path d="M6 170 L18 150 H44" />
        </g>
        <g class="lm-fg">
          <path d="M70 64 C62 60 62 50 68 44 C70 50 74 52 73 64" />
          <path d="M106 64 C114 60 114 50 108 44 C106 50 102 52 103 64" />
          <path d="M70 64 H106" />
          <path d="M58 78 Q88 72 118 78 L108 64 H68 Z" class="lm-fill" />
          <path d="M68 78 V88 M108 78 V88" />
          <path d="M50 100 Q88 94 126 100 L112 88 H64 Z" class="lm-fill" />
          <path d="M62 100 V112 M114 100 V112" />
          <path d="M44 124 Q88 118 132 124 L116 112 H60 Z" class="lm-fill" />
          <path d="M76 118 L88 106 L100 118" />
          <path d="M56 124 V148 M120 124 V148" />
          <path d="M44 148 H132" />
          <path d="M50 148 L40 170 H136 L126 148" />
          <path d="M46 159 H130" />
        </g>`
    },
    {
      id: "sendai",
      cityId: "sendai",
      city: "仙台市",
      name: "仙台市",
      subtitle: "伊達政宗弦月像 × 青葉松",
      badge: "東北",
      group: "city",
      isTokyo: false,
      ariaLabel: "仙台伊達政宗騎馬像與青葉松",
      svg: `
        <g class="lm-bg">
          <path d="M4 170 L18 148 H48" />
          <path d="M22 148 Q16 116 34 92" />
          <path d="M8 106 Q24 94 42 104 M14 92 Q32 82 48 92" />
          <path d="M124 148 H134 L138 170" />
        </g>
        <g class="lm-fg">
          <path d="M76 44 C82 54 102 44 114 20 C102 38 86 44 76 44 Z" />
          <path d="M80 56 A7 7 0 0 1 94 56 Z" />
          <path d="M78 58 H96" />
          <path d="M81 62 L76 86 H98 L95 62 Z" />
          <path d="M78 68 L66 76" />
          <path d="M62 72 L52 62 L44 72 L48 78 L58 76 Q62 84 62 94" />
          <path d="M52 62 L50 56 M55 64 Q64 70 68 84" />
          <path d="M62 94 Q68 86 84 86 H104 Q116 86 118 100 Q118 108 112 112" />
          <path d="M70 106 Q86 108 102 106" />
          <path d="M64 98 L54 110 L62 122" />
          <path d="M72 104 L70 134" />
          <path d="M100 106 L96 134" />
          <path d="M108 104 L116 134" />
          <path d="M118 96 Q128 104 125 124" />
          <path d="M46 134 H126" />
          <rect x="52" y="134" width="68" height="36" rx="1" class="lm-fill" />
          <path d="M52 144 H120" />
        </g>`
    },
    {
      id: "kumamoto",
      cityId: "kumamoto",
      city: "熊本市",
      name: "熊本市",
      subtitle: "熊本城大小天守閣建築",
      badge: "九州",
      group: "city",
      isTokyo: false,
      ariaLabel: "熊本城大小天守閣建築與阿蘇山",
      svg: `
        <g class="lm-bg">
          <path d="M2 152 L14 128 L22 134 L34 116 L44 128" />
          <path d="M34 110 Q30 98 36 88 Q41 80 37 70" />
          <path d="M4 170 L14 148 H28" />
        </g>
        <g class="lm-fg">
          <path d="M34 78 H50" />
          <path d="M26 90 Q42 84 58 90 L50 78 H34 Z" class="lm-fill" />
          <path d="M32 90 V102 M52 90 V102" />
          <path d="M20 114 Q42 108 60 114 L54 102 H30 Z" class="lm-fill" />
          <path d="M30 114 V136 M40 120 V128 M50 120 V128" />
          <path d="M84 36 Q81 31 84 28 M112 36 Q115 31 112 28" />
          <path d="M84 36 H112" />
          <path d="M72 52 Q98 45 124 52 L112 36 H84 Z" class="lm-fill" />
          <path d="M80 52 V66 M116 52 V66 M90 56 V63 M98 56 V63 M106 56 V63" />
          <path d="M62 82 Q98 74 132 82 L118 66 H78 Z" class="lm-fill" />
          <path d="M84 80 L98 66 L112 80" />
          <path d="M72 82 V98 M124 82 V98 M84 86 V94 M98 86 V94 M112 86 V94" />
          <path d="M54 114 Q98 106 138 114 L126 98 H70 Z" class="lm-fill" />
          <path d="M84 112 Q98 100 112 112" />
          <path d="M64 114 V136 M128 114 V136 M78 119 V130 M98 119 V130 M114 119 V130" />
          <path d="M22 170 Q30 156 32 136 H128 Q130 156 138 170 H22" />
          <path d="M31 148 H129 M27 160 H133" />
          <path d="M62 136 Q60 154 56 170" />
        </g>`
    },
    {
      id: "kanazawa",
      cityId: "kanazawa",
      city: "金澤市",
      name: "金澤市",
      subtitle: "金澤車站鼓門 × 玻璃穹頂",
      badge: "北陸",
      group: "city",
      isTokyo: false,
      ariaLabel: "金澤車站鼓門與迎賓玻璃穹頂",
      svg: `
        <g class="lm-bg">
          <path d="M52 108 Q90 38 128 108" />
          <path d="M62 84 Q90 54 118 84" />
          <path d="M76 62 L66 78 M90 48 V76 M104 62 L114 78" />
          <path d="M78 170 V134 H102 V170 M86 134 V170 M94 134 V170 M78 148 H102" />
          <path d="M22 118 V121" />
          <path d="M10 130 Q22 121 34 130 Z" />
          <rect x="17" y="130" width="10" height="9" />
          <path d="M14 139 H30" />
          <path d="M19 139 Q16 152 13 166 M25 139 Q28 154 31 170" />
          <path d="M4 170 H136" />
        </g>
        <g class="lm-fg">
          <path d="M40 76 Q90 66 140 76" />
          <path d="M58 73 V79 M74 71 V77 M90 70 V77 M106 71 V77 M122 73 V79" />
          <path d="M44 82 Q68 75 90 78 Q112 75 136 82 L133 93 Q112 87 90 90 Q68 87 47 93 Z" class="lm-fill" />
          <path d="M50 87 Q90 82 130 87" />
          <path d="M57 90 Q64 130 56 170 H76 Q68 130 75 90 Z" class="lm-fill" />
          <path d="M59 102 L73 114 M73 102 L59 114 M61 116 L71 128 M71 116 L61 128 M62 132 L72 144 M71 132 L60 144 M60 148 L74 160 M73 148 L58 160" />
          <path d="M105 90 Q112 130 104 170 H124 Q116 130 123 90 Z" class="lm-fill" />
          <path d="M107 102 L121 114 M121 102 L107 114 M109 116 L119 128 M119 116 L109 128 M110 132 L120 144 M119 132 L108 144 M108 148 L122 160 M121 148 L106 160" />
          <path d="M51 170 H81 M99 170 H129" />
        </g>`
    },

    // ---------- Tokyo Districts (5 Additional Areas) ----------
    {
      id: "tokyo-asakusa",
      cityId: "tokyo",
      city: "東京都",
      name: "東京・淺草",
      subtitle: "雷門大燈籠 × 晴空塔",
      badge: "東京分區",
      group: "tokyo-area",
      isTokyo: true,
      ariaLabel: "東京淺草雷門大燈籠與晴空塔",
      svg: `
        <g class="lm-bg">
          <path d="M36 6 V36" />
          <path d="M34 36 L22 170 M38 36 L50 170" />
          <path d="M31 54 H41 M30 60 H42" />
          <path d="M27 88 H45 M26 96 H46" />
          <path d="M29 114 L43 128 M43 114 L29 128 M26 140 L46 156 M46 140 L26 156" />
        </g>
        <g class="lm-fg">
          <path d="M68 82 H120" />
          <path d="M52 104 Q70 96 68 82 M136 104 Q118 96 120 82" />
          <path d="M52 104 Q94 111 136 104" />
          <path d="M60 113 H128" />
          <path d="M66 113 V170 M122 113 V170 M76 113 V170 M112 113 V170" />
          <path d="M66 130 H76 M112 130 H122 M66 152 H76 M112 152 H122" />
          <path d="M94 113 V121" />
          <ellipse cx="94" cy="141" rx="15.5" ry="20" class="lm-fill" />
          <path d="M85 122 H103 M86 160 H102" />
          <path d="M80 133 Q94 137 108 133 M79 141 Q94 145 109 141 M81 149 Q94 153 107 149" />
          <path d="M94 161 V167" />
        </g>`
    },
    {
      id: "tokyo-shibuya",
      cityId: "tokyo",
      city: "東京都",
      name: "東京・澀谷",
      subtitle: "SHIBUYA SKY × 十字路口",
      badge: "東京分區",
      group: "tokyo-area",
      isTokyo: true,
      ariaLabel: "東京澀谷 SKY 與十字路口",
      svg: `
        <g class="lm-bg">
          <path d="M12 146 V98 H36 V146" />
          <path d="M18 110 H30 M18 122 H30 M18 134 H30" />
          <path d="M36 146 V74 H62 V146" />
          <path d="M42 86 H56 M42 98 H56 M42 110 H56 M42 122 H56" />
          <path d="M114 146 V96 H134 V146" />
          <path d="M120 108 H128 M120 120 H128 M120 132 H128" />
        </g>
        <g class="lm-fg">
          <path d="M66 146 V32 L78 22 H108 V146" />
          <path d="M66 32 H108 M78 22 V146 M94 22 V146" />
          <path d="M66 50 H108 M66 68 H108 M66 86 H108 M66 104 H108 M66 122 H108" />
          <path d="M76 16 H106" />
          <path d="M6 150 H134" />
          <path d="M14 170 L56 150 M126 170 L84 150" />
          <path d="M26 164 H44 M96 164 H114 M44 156 H60 M80 156 H96" />
          <path d="M52 170 L66 154 M66 170 L74 154 M80 170 L82 154 M94 170 L90 154" />
        </g>`
    },
    {
      id: "tokyo-harajuku",
      cityId: "tokyo",
      city: "東京都",
      name: "東京・原宿",
      subtitle: "明治神宮大鳥居 × 森林",
      badge: "東京分區",
      group: "tokyo-area",
      isTokyo: true,
      ariaLabel: "東京原宿明治神宮大鳥居與森林參道",
      svg: `
        <g class="lm-bg">
          <path d="M6 130 Q14 102 28 108 Q38 82 54 96 Q64 84 74 98" />
          <path d="M108 98 Q122 82 134 108" />
          <path d="M20 170 V116 M38 170 V106 M124 170 V110" />
          <path d="M10 148 Q16 143 22 148 M13 148 V154 H19 V148 M16 154 V170 M11 170 H21" />
        </g>
        <g class="lm-fg">
          <path d="M36 58 Q84 70 132 58" />
          <path d="M40 66 Q84 76 128 66" />
          <path d="M36 58 L40 66 M132 58 L128 66" />
          <path d="M44 88 H124" />
          <path d="M56 70 L50 170 M112 70 L118 170" />
          <path d="M44 170 H58 M110 170 H124" />
          <rect x="79" y="70" width="10" height="18" rx="1" class="lm-fill" />
          <path d="M53 118 H57 M111 118 H115" />
        </g>`
    },
    {
      id: "tokyo-station",
      cityId: "tokyo",
      city: "東京都",
      name: "東京・丸之內",
      subtitle: "東京車站紅磚圓頂 × 高樓",
      badge: "東京分區",
      group: "tokyo-area",
      isTokyo: true,
      ariaLabel: "東京車站丸之內紅磚圓頂與都會高樓",
      svg: `
        <g class="lm-bg">
          <path d="M14 114 V48 H44 V114" />
          <path d="M22 60 V108 M30 60 V108 M38 60 V108" />
          <path d="M50 112 V24 H84 V92" />
          <path d="M60 36 V96 M70 36 V88" />
          <path d="M96 86 V40 H126 V112" />
          <path d="M106 52 V84 M116 52 V98" />
        </g>
        <g class="lm-fg">
          <path d="M96 66 V76" />
          <path d="M72 98 Q96 72 120 98" />
          <path d="M70 98 H122 M72 110 H120" />
          <path d="M84 98 V110 M96 98 V110 M108 98 V110" />
          <path d="M72 110 V170 M120 110 V170" />
          <path d="M10 170 V120 L20 108 H72" />
          <path d="M10 120 H72 M10 138 H120 M10 154 H72" />
          <path d="M24 128 V135 M38 128 V135 M52 128 V135" />
          <path d="M24 146 V152 M38 146 V152 M52 146 V152" />
          <path d="M84 170 V146 A12 12 0 0 1 108 146 V170" />
          <circle cx="96" cy="124" r="5" />
        </g>`
    },
    {
      id: "tokyo-odaiba",
      cityId: "tokyo",
      city: "東京都",
      name: "東京・台場",
      subtitle: "彩虹大橋 × 富士電視台",
      badge: "東京分區",
      group: "tokyo-area",
      isTokyo: true,
      ariaLabel: "東京台場彩虹大橋與富士電視台球體",
      svg: `
        <g class="lm-bg">
          <path d="M84 140 V64 H134 V140" />
          <path d="M84 84 H134 M84 114 H134 M100 64 V140 M118 64 V140" />
          <circle cx="109" cy="96" r="14" class="lm-bg-fill" />
          <path d="M6 164 Q26 158 46 164 T86 164 T134 164" />
          <path d="M22 170 Q42 166 62 170 T106 170" />
        </g>
        <g class="lm-fg">
          <path d="M36 156 V72 M44 156 V72 M36 80 H44 M36 102 H44 M36 124 H44" />
          <path d="M94 156 V72 M102 156 V72 M94 80 H102 M94 102 H102 M94 124 H102" />
          <path d="M4 132 Q22 116 38 74 Q69 134 98 74 Q116 116 136 132" />
          <path d="M20 118 V138 M54 104 V138 M69 114 V138 M84 104 V138 M118 118 V138" />
          <path d="M4 138 H136 M4 144 H136" />
        </g>`
    }
  ];

  const CITIES = [
    {
      id: "tokyo",
      name: "東京都",
      shortName: "東京",
      prefecture: "東京都",
      enName: "Tokyo",
      lat: 35.6812,
      lng: 139.7671,
      defaultLandmark: "tokyo-tower"
    },
    {
      id: "osaka",
      name: "大阪市",
      shortName: "大阪",
      prefecture: "大阪府",
      enName: "Osaka",
      lat: 34.6937,
      lng: 135.5023,
      defaultLandmark: "osaka"
    },
    {
      id: "kyoto",
      name: "京都市",
      shortName: "京都",
      prefecture: "京都府",
      enName: "Kyoto",
      lat: 35.0116,
      lng: 135.7681,
      defaultLandmark: "kyoto"
    },
    {
      id: "fukuoka",
      name: "福岡市",
      shortName: "福岡",
      prefecture: "福岡県福岡市",
      enName: "Fukuoka",
      lat: 33.5902,
      lng: 130.4017,
      defaultLandmark: "fukuoka"
    },
    {
      id: "okinawa",
      name: "沖繩縣",
      shortName: "沖繩",
      prefecture: "沖縄県",
      enName: "Okinawa",
      lat: 26.2124,
      lng: 127.6809,
      defaultLandmark: "okinawa"
    },
    {
      id: "sapporo",
      name: "札幌市",
      shortName: "札幌",
      prefecture: "北海道札幌市",
      enName: "Sapporo",
      lat: 43.0618,
      lng: 141.3545,
      defaultLandmark: "sapporo"
    },
    {
      id: "nagoya",
      name: "名古屋市",
      shortName: "名古屋",
      prefecture: "愛知県名古屋市",
      enName: "Nagoya",
      lat: 35.1709,
      lng: 136.8815,
      defaultLandmark: "nagoya"
    },
    {
      id: "sendai",
      name: "仙台市",
      shortName: "仙台",
      prefecture: "宮城県仙台市",
      enName: "Sendai",
      lat: 38.2682,
      lng: 140.8694,
      defaultLandmark: "sendai"
    },
    {
      id: "kumamoto",
      name: "熊本市",
      shortName: "熊本",
      prefecture: "熊本県熊本市",
      enName: "Kumamoto",
      lat: 32.8031,
      lng: 130.7079,
      defaultLandmark: "kumamoto"
    },
    {
      id: "kanazawa",
      name: "金澤市",
      shortName: "金澤",
      prefecture: "石川県金沢市",
      enName: "Kanazawa",
      lat: 36.5781,
      lng: 136.6481,
      defaultLandmark: "kanazawa"
    }
  ];

  function getBrandIcon(id) {
    return BRAND_ICONS.find((item) => item.id === id) || BRAND_ICONS[0];
  }

  function renderBrandMark(iconId, brandText, hankoAuto) {
    const icon = getBrandIcon(iconId);
    if (icon.id === "hanko") {
      const ch = hankoAuto !== false ? firstVisibleChar(brandText) : "旅";
      return icon.render(ch);
    }
    return icon.render();
  }

  function getLandmark(id) {
    return LANDMARKS.find((item) => item.id === id) || LANDMARKS[0];
  }

  function getCity(id) {
    return CITIES.find((item) => item.id === id) || CITIES[0];
  }

  window.TRIP_VISUALS = {
    BRAND_ICONS,
    LANDMARKS,
    CITIES,
    DEFAULT_BRAND_ICON: "dot",
    DEFAULT_LANDMARK: "tokyo-tower",
    DEFAULT_CITY: "tokyo",
    getBrandIcon,
    renderBrandMark,
    getLandmark,
    getCity,
    firstVisibleChar
  };
})();
