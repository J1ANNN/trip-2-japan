/* ==========================================================================
   Tokyo 8 Days — 2027/01/06–01/13 Personal Trip Data (Minimalist Bulleted)
   ========================================================================== */

window.DEFAULT_TRIP_DATA = {
  meta: {
    title: "東京、八日間。",
    subtitle: "新宿 · 河口湖 · 淺草。黃敦健的首次東京冬日慢旅，帶著 Sony a7C II + Tamron 28-75mm，chill 漫步不排太滿。",
    dateRange: "2027 / 01 / 06 (三) — 01 / 13 (三)",
    travelers: "1/6–9 四人團 · 1/9晚–13 兩人行",
    exchangeRate: 0.209,
    budgetCapJpy: 230000,
    hotelDeparturesAdded: true,
    checklistDueAdded: true,
    transitLinesAdded: true,
    flight: {
      outbound: "1/6 JX804 · TPE T1 15:00 → NRT T2 19:00",
      inbound: "1/13 JX801 · NRT T2 13:45 → TPE T1 16:50",
      note: "星宇航空經濟艙（已確認機位）· 去程約 3h / 回程約 4h5m · 全程大眾運輸＋巴士"
    },
    hotel: {
      name: "新宿 NUTS · 河口湖 HAOSTAY · 淺草 Mi-HOTEL",
      address: "1/6–7 新宿 CITY HOTEL N.U.T.S（東京都新宿区新宿 1-16-5，新宿御苑前站 3 號口步行 2–3 分）｜1/8 河口湖 HAOSTAY（大池公園一帶，分館未確認）",
      checkIn: "1/9–13 Mi-HOTEL ASAKUSA 浅草（已確認 4 晚 NT$9,735）· 台東區千束 1-15-5（與 LA・PACE 同棟）· 入住 16:00–00:00／退房 11:00（自助入住、無電梯）",
      mapQuery: "Mi-HOTEL ASAKUSA 東京都台東区千束1-15-5"
    },
    hotels: [
      {
        id: "h1",
        when: "1/6–1/8",
        nights: 2,
        name: "新宿 CITY HOTEL N.U.T.S",
        address: "東京都新宿区新宿 1-16-5",
        note: "新宿御苑前站 3 號口步行 2–3 分",
        phone: "03-5379-1041",
        mapQuery: "Shinjuku City Hotel N.U.T.S Tokyo 東京都新宿区新宿1-16-5",
        stopId: "d1-2",
        checkIn: "16:00",
        checkOut: "10:00"
      },
      {
        id: "h2",
        when: "1/8–1/9",
        nights: 1,
        name: "河口湖 HAOSTAY",
        address: "大池公園一帶",
        note: "分館未確認；電話是船津 251-4 本館的",
        phone: "0555-28-4377",
        mapQuery: "HAOSTAY 山梨県南都留郡富士河口湖町船津251-4",
        stopId: "d3-4",
        checkIn: "",
        checkOut: ""
      },
      {
        id: "h3",
        when: "1/9–1/13",
        nights: 4,
        name: "淺草 Mi-HOTEL ASAKUSA",
        address: "台東區千束 1-15-5（與 LA・PACE 同棟）",
        note: "已確認 NT$9,735 · 入住 16:00–00:00／退房 11:00 · 自助入住、無電梯",
        phone: "",
        mapQuery: "Mi-HOTEL ASAKUSA 東京都台東区千束1-15-5",
        stopId: "d4-6",
        checkIn: "16:00",
        checkOut: "11:00"
      }
    ]
  },
  days: [
    {
      id: 1,
      date: "1/6 (三)",
      shortTitle: "抵達新宿",
      title: "抵達新宿",
      area: "成田 T2 · 新宿（4 人團）",
      summary: "晚班機抵達成田 T2，搭 N'EX 直達新宿放行李，歌舞伎町輕鬆吃宵夜早休息。",
      highlights: {
        photo: "歌舞伎町霓虹",
        tip: "晚到，不排太多"
      },
      photo: "",
      stops: [
        {
          id: "d1-1",
          time: "19:00",
          title: "抵達成田機場 T2（星宇 JX804）",
          category: "transit",
          note: "15:00 台北桃園 T1 起飛 → 19:00 抵達成田 T2（飛行約 3 小時）\n入境領行李後，搭 N'EX 成田特快直達新宿（約 90 分）\n到 B1 的 JR 售票機劃位（全車指定席）；晚間班次較疏，下機先查下一班\nN'EX 時刻表：https://www.jreast.co.jp/multi/zh-CHT/nex/index.html",
          transit: "N'EX 成田機場 T2 → 新宿",
          cost: 3250,
          mapQuery: "Narita International Airport Terminal 2",
          lat: 35.772,
          lng: 140.3863,
          done: false
        },
        {
          id: "d1-2",
          time: "21:30",
          title: "入住 新宿 CITY HOTEL N.U.T.S",
          category: "stay",
          note: "預估 21:30–22:00 抵達新宿（估計值）\n1/6、1/7 連住兩晚（已確認）；入住 16:00 起（24H 櫃台）／退房 10:00\n地址：東京都新宿区新宿 1-16-5（丸之內線新宿御苑前站 3 號口步行 2–3 分，至歌舞伎町步行約 10–15 分）",
          transit: "丸之內線新宿御苑前站 3 號口步行 2–3 分",
          cost: 0,
          mapQuery: "Shinjuku City Hotel N.U.T.S Tokyo 東京都新宿区新宿1-16-5",
          lat: 35.6898,
          lng: 139.7108,
          done: false
        },
        {
          id: "d1-3",
          time: "22:00",
          title: "歌舞伎町宵夜・霓虹夜拍",
          category: "food",
          note: "晚到不排滿，在歌舞伎町一帶找宵夜、早點休息\n拍照：歌舞伎町霓虹街景（a7C II + 28-75mm）",
          transit: "歌舞伎町步行",
          cost: 2000,
          mapQuery: "Kabukicho Shinjuku Tokyo",
          lat: 35.6948,
          lng: 139.703,
          done: false
        }
      ]
    },
    {
      id: 2,
      date: "1/7 (四)",
      shortTitle: "明治神宮・表參道",
      title: "明治神宮・表參道",
      area: "原宿 · 表參道 · 新宿（4 人團）",
      summary: "上午趁人少拍明治神宮參道，午間逛表參道鬼塚虎與 Diptyque、竹下通散步，不去澀谷。",
      highlights: {
        photo: "明治神宮參道・表參道",
        shop: "鬼塚虎・Diptyque",
        tip: "不去澀谷；戰利品需帶去河口湖"
      },
      photo: "assets/tokyo-shrine.jpg",
      stops: [
        {
          id: "d2-0",
          time: "08:30",
          title: "從新宿 NUTS 出發",
          category: "stay",
          note: "吃完早餐輕裝出門，前往原宿明治神宮\n路線：步行至 JR 新宿站搭山手線 → 原宿（或新宿三丁目搭副都心線 → 明治神宮前）",
          transit: "步行至新宿站（約 15 分，估計）",
          cost: 0,
          mapQuery: "Shinjuku City Hotel N.U.T.S Tokyo 東京都新宿区新宿1-16-5",
          lat: 35.6898,
          lng: 139.7108,
          done: false
        },
        {
          id: "d2-1",
          time: "09:00",
          title: "明治神宮參拜",
          category: "sight",
          note: "上午參道人潮少，適合用 28-75mm 慢拍林蔭參道與鳥居",
          transit: "JR 山手線 新宿 → 原宿",
          cost: 500,
          mapQuery: "Meiji Jingu Tokyo",
          lat: 35.6764,
          lng: 139.6993,
          done: false
        },
        {
          id: "d2-2",
          time: "12:00",
          title: "表參道：鬼塚虎 Onitsuka Tiger 旗艦店",
          category: "shop",
          note: "地址：神宮前 4-24-14（11:00–20:00；2026/11 起免稅改先付後退，結帳出示護照登記）\n今日購買戰利品需自己帶去河口湖（1/8–1/9）\n備案：銀座概念店（銀座 5-6-2）／新宿全球最大旗艦店（新宿 3-11-26）",
          transit: "原宿步行至表參道",
          cost: 3000,
          mapQuery: "Onitsuka Tiger Omotesando Jingumae 4-24-14 Tokyo",
          lat: 35.6677,
          lng: 139.7082,
          done: false
        },
        {
          id: "d2-3",
          time: "14:00",
          title: "Diptyque 表參道旗艦店",
          category: "shop",
          note: "地址：神宮前 5-10-10（營業 11:00–20:00）\n順路拍表參道街景；備案：銀座三越 1F、伊勢丹新宿本館 1F",
          transit: "表參道步行",
          cost: 0,
          mapQuery: "Diptyque Omotesando Jingumae 5-10-10 Tokyo",
          lat: 35.6669,
          lng: 139.7069,
          done: false
        },
        {
          id: "d2-4",
          time: "15:30",
          title: "原宿竹下通散步",
          category: "sight",
          note: "輕鬆散步逛原宿街區，今天不去澀谷",
          transit: "表參道步行至竹下通",
          cost: 1500,
          mapQuery: "Takeshita Street Harajuku Tokyo",
          lat: 35.6716,
          lng: 139.7031,
          done: false
        },
        {
          id: "d2-5",
          time: "18:30",
          title: "回新宿晚餐・休息",
          category: "food",
          note: "續住 NUTS 酒店第 2 晚\n整理隔天一早前往河口湖的行李與今日購物袋",
          transit: "JR 山手線 原宿 → 新宿",
          cost: 2500,
          mapQuery: "Shinjuku Station Tokyo",
          lat: 35.6896,
          lng: 139.7006,
          done: false
        }
      ]
    },
    {
      id: 3,
      date: "1/8 (五)",
      shortTitle: "出發河口湖",
      title: "出發河口湖",
      area: "新宿 → 河口湖（4 人團）",
      summary: "一早新宿搭高速巴士到河口湖（不租車），寄放行李後湖邊慢逛，傍晚看富士山日落。",
      highlights: {
        photo: "河口湖北岸日落",
        tip: "不租車；確認 1/8 去程巴士（12/8 已開賣）"
      },
      photo: "assets/tokyo-fuji.jpg",
      stops: [
        {
          id: "d3-0",
          time: "07:30",
          title: "新宿 NUTS 退房・出發",
          category: "stay",
          note: "退房（10:00 前）並帶齊 1/7 戰利品與行李\n步行前往 Busta 新宿（新宿站南口 4F）搭 08:00 高速巴士，預留找搭車處時間",
          transit: "步行至 Busta 新宿（約 15–20 分，估計）",
          cost: 0,
          mapQuery: "Shinjuku City Hotel N.U.T.S Tokyo 東京都新宿区新宿1-16-5",
          lat: 35.6898,
          lng: 139.7108,
          done: false
        },
        {
          id: "d3-1",
          time: "08:00",
          title: "新宿搭高速巴士前往河口湖",
          category: "transit",
          note: "車程約 2 小時，全程不租車（巴士／大眾運輸／必要時計程車）\n待辦：確認是否已訂 1/8 去程巴士（12/8 已開賣；1/9 回程另訂直達秋葉原班次）\n訂票與時刻表：https://www.highwaybus.com/gp/inbound/inbPlanList?lineId=110",
          transit: "高速巴士 Busta 新宿 → 河口湖站",
          cost: 2200,
          mapQuery: "Busta Shinjuku Express Bus Terminal",
          lat: 35.6884,
          lng: 139.7006,
          done: false
        },
        {
          id: "d3-2",
          time: "10:30",
          title: "寄放行李・河口湖周邊慢逛",
          category: "sight",
          note: "先寄放行李，湖畔散步與在地午餐，步調放慢",
          transit: "河口湖周遊巴士／步行",
          cost: 3000,
          mapQuery: "Kawaguchiko Station Japan",
          lat: 35.4983,
          lng: 138.7689,
          done: false
        },
        {
          id: "d3-3",
          time: "16:00",
          title: "河口湖北岸・富士山日落",
          category: "sight",
          note: "拍照：Tamron 75mm 端拍富士山日落（1/8 日落 16:48，建議 16:00 前到位）\n零下電池掉電快，備用電池放外套內袋保暖",
          transit: "河口湖北岸",
          cost: 0,
          mapQuery: "Oike Park Kawaguchiko",
          lat: 35.5138,
          lng: 138.7565,
          done: false
        },
        {
          id: "d3-4",
          time: "18:00",
          title: "入住 河口湖 HAOSTAY",
          category: "stay",
          note: "分館尚未確認（大池公園周邊常見為船津 251-4 本館或河口 2793 美術館前館，請核對訂房信）\n早點休息，準備隔日 6:25 出門拍日出（1/9 日出 06:55）",
          transit: "大池公園周邊",
          cost: 0,
          mapQuery: "HAOSTAY 山梨県南都留郡富士河口湖町船津251-4",
          lat: 35.5112,
          lng: 138.7545,
          done: false
        }
      ]
    },
    {
      id: 4,
      date: "1/9 (六)",
      shortTitle: "日出・回東京",
      title: "日出・回東京",
      area: "河口湖 · 忍野八海 → 秋葉原 → 淺草（晚間改 2 人行）",
      summary: "清晨大池公園拍日出、上午忍野八海；下午搭高速巴士直達秋葉原轉筑波快線到淺草（免經新宿、免 JR 轉乘）。",
      highlights: {
        photo: "大池公園日出 06:55・忍野八海",
        tip: "巴士直達秋葉原轉 TX；住 Mi-HOTEL 淺草"
      },
      photo: "",
      stops: [
        {
          id: "d4-0",
          time: "06:25",
          title: "從河口湖 HAOSTAY 出發",
          category: "stay",
          note: "天未亮先出門拍日出，相機與備用電池放外套內袋保暖\n行李先留在房內，08:00 回飯店早餐・退房",
          transit: "步行至大池公園約 5 分",
          cost: 0,
          mapQuery: "HAOSTAY 山梨県南都留郡富士河口湖町船津251-4",
          lat: 35.5112,
          lng: 138.7545,
          done: false
        },
        {
          id: "d4-1",
          time: "06:30",
          title: "大池公園拍富士山日出",
          category: "sight",
          note: "6:25 出門步行約 5 分（1/9 日出 06:55，先拍晨曦藍調）；75mm 端拍攝、備用電池放內袋\n未定案：是否改走長崎公園日出（步行約 20–30 分估計）",
          transit: "HAOSTAY 步行約 5 分",
          cost: 0,
          mapQuery: "Oike Park Kawaguchiko",
          lat: 35.5136,
          lng: 138.7564,
          done: false
        },
        {
          id: "d4-2",
          time: "08:00",
          title: "回飯店早餐・退房・寄放行李",
          category: "stay",
          note: "返回 HAOSTAY 吃早餐暖身、退房並寄放行李",
          transit: "步行返回 HAOSTAY",
          cost: 0,
          mapQuery: "HAOSTAY 山梨県南都留郡富士河口湖町船津251-4",
          lat: 35.5112,
          lng: 138.7545,
          done: false
        },
        {
          id: "d4-3",
          time: "09:30",
          title: "忍野八海",
          category: "sight",
          note: "搭路線巴士往返，拍攝湧泉池景與富士山\n車程約 25–30 分、每小時約 1–2 班，出發前先記好回河口湖站的時刻\n路線巴士時刻表：https://bus.fujikyu.co.jp/rosen/fujikko",
          transit: "路線巴士 河口湖站 → 忍野八海",
          cost: 2500,
          mapQuery: "Oshino Hakkai Yamanashi",
          lat: 35.46,
          lng: 138.8327,
          done: false
        },
        {
          id: "d4-4",
          time: "14:30",
          title: "高速巴士：河口湖直達秋葉原",
          category: "transit",
          note: "車程約 2 小時 15 分、約 ¥2,200，與 4 人團分開搭\nFuji Express、VIP Liner 皆有；1 月班次需查時刻表與訂票\n富士急秋葉原線時刻表：https://bus.fujikyu.co.jp/highway/detail/id/41",
          transit: "直達巴士 河口湖站 → 秋葉原",
          cost: 2200,
          mapQuery: "Kawaguchiko Station Japan",
          lat: 35.4983,
          lng: 138.7689,
          done: false
        },
        {
          id: "d4-5",
          time: "17:00",
          title: "秋葉原轉筑波快線（TX）至淺草",
          category: "transit",
          note: "不用經新宿、不用 JR 轉乘，直接轉搭筑波快線到淺草\n行李自己扛，不使用宅配\nTX 月台在地下深處，帶行李請走電梯",
          transit: "TX 筑波快線 秋葉原 → 淺草",
          cost: 210,
          mapQuery: "Tsukuba Express Asakusa Station Tokyo",
          lat: 35.6984,
          lng: 139.7731,
          done: false
        },
        {
          id: "d4-6",
          time: "18:30",
          title: "入住 淺草 Mi-HOTEL ASAKUSA",
          category: "stay",
          note: "1/9–1/13 連住 4 晚（已確認 NT$9,735）；與朋友會合改 2 人行\n地址：東京都台東区千束 1-15-5（與 LA・PACE ASAKUSA 同棟）\n入住 16:00–00:00／退房 11:00（線上自助入住、無電梯，需事前告知抵達時間）",
          transit: "TX 淺草站步行約 5 分",
          cost: 0,
          mapQuery: "Mi-HOTEL ASAKUSA 東京都台東区千束1-15-5",
          lat: 35.7187,
          lng: 139.7922,
          done: false
        }
      ]
    },
    {
      id: 5,
      date: "1/10 (日)",
      shortTitle: "淺草・上野",
      title: "淺草・上野（已定案）",
      area: "淺草 · 上野（2 人行）",
      summary: "早晨趁人少拍雷門與仲見世通，中午慢慢吃，午後上野公園散步，傍晚阿美橫丁採買藥妝。",
      highlights: {
        photo: "雷門・上野公園",
        shop: "阿美橫丁藥妝",
        tip: "已定案"
      },
      photo: "",
      stops: [
        {
          id: "d5-0",
          time: "08:15",
          title: "從 Mi-HOTEL ASAKUSA 出發",
          category: "stay",
          note: "輕鬆出門，趁早上人少步行前往雷門・淺草寺",
          transit: "步行至雷門（約 15 分，估計）",
          cost: 0,
          mapQuery: "Mi-HOTEL ASAKUSA 東京都台東区千束1-15-5",
          lat: 35.7187,
          lng: 139.7922,
          done: false
        },
        {
          id: "d5-1",
          time: "08:30",
          title: "淺草寺・仲見世通",
          category: "sight",
          note: "早上雷門人少好拍，沿仲見世通散步參拜",
          transit: "淺草步行前往",
          cost: 1000,
          mapQuery: "Kaminarimon Senso-ji Tokyo",
          lat: 35.7148,
          lng: 139.7967,
          done: false
        },
        {
          id: "d5-2",
          time: "12:00",
          title: "慢慢吃午餐",
          category: "food",
          note: "淺草周邊悠閒午餐，不趕行程",
          transit: "淺草周邊步行",
          cost: 2000,
          mapQuery: "Asakusa Tokyo",
          lat: 35.7124,
          lng: 139.7952,
          done: false
        },
        {
          id: "d5-3",
          time: "14:00",
          title: "上野公園散步",
          category: "sight",
          note: "拍照：冬日上野公園街景與園區散策",
          transit: "銀座線 淺草 → 上野（約 5 分）",
          cost: 500,
          mapQuery: "Ueno Park Tokyo",
          lat: 35.7156,
          lng: 139.7745,
          done: false
        },
        {
          id: "d5-4",
          time: "17:00",
          title: "阿美橫丁・藥妝採買",
          category: "shop",
          note: "集中逛藥妝並吃晚餐，帶護照辦免稅（2026/11 起改先付後退、免封袋，但消耗品仍不可於日本境內拆用）",
          transit: "上野公園步行 5 分",
          cost: 8000,
          mapQuery: "Ameyoko Shopping District Ueno Tokyo",
          lat: 35.7101,
          lng: 139.7745,
          done: false
        }
      ]
    },
    {
      id: 6,
      date: "1/11 (一)",
      shortTitle: "築地・澀谷",
      title: "築地・澀谷（已定案）",
      area: "築地 · 澀谷（2 人行 · 成人之日）",
      summary: "成人之日澀谷人潮較多、行程放慢。上午築地早午餐，下午逛 Oakley 旗艦店，傍晚澀谷 Sky 看日落。",
      highlights: {
        photo: "澀谷 Sky 日落",
        shop: "Oakley 旗艦店",
        tip: "成人之日人多；Sky 禁腳架與包包"
      },
      photo: "",
      stops: [
        {
          id: "d6-0",
          time: "09:00",
          title: "從 Mi-HOTEL ASAKUSA 出發",
          category: "stay",
          note: "步行至都營淺草線淺草站，搭往東銀座轉日比谷線至築地\n今天行程到晚上，帶護照（Oakley 免稅）並輕裝出門（SHIBUYA SKY 禁帶包包）",
          transit: "步行至淺草站（約 10–15 分，估計）",
          cost: 0,
          mapQuery: "Mi-HOTEL ASAKUSA 東京都台東区千束1-15-5",
          lat: 35.7187,
          lng: 139.7922,
          done: false
        },
        {
          id: "d6-1",
          time: "09:30",
          title: "築地場外市場早午餐",
          category: "food",
          note: "上午吃早午餐、中午慢慢吃，建議備少量日圓現金",
          transit: "都營淺草線・日比谷線 淺草 → 築地（東銀座轉車）",
          cost: 3500,
          mapQuery: "Tsukiji Outer Market Tokyo",
          lat: 35.6655,
          lng: 139.7707,
          done: false
        },
        {
          id: "d6-2",
          time: "14:00",
          title: "澀谷 Oakley Store Shibuya",
          category: "shop",
          note: "地址：道玄坂 2-29-22（11:00–21:00），日本旗艦店可客製刺繡\n當天為成人之日（成人の日），人潮較多步調放慢；帶護照辦免稅",
          transit: "日比谷線・銀座線 築地 → 澀谷（銀座轉車）",
          cost: 0,
          mapQuery: "Oakley Store Shibuya Dogenzaka 2-29-22 Tokyo",
          lat: 35.6584,
          lng: 139.6966,
          done: false
        },
        {
          id: "d6-3",
          time: "16:15",
          title: "澀谷 Sky 日落",
          category: "sight",
          note: "1/11 澀谷日落 16:47；14 天前開搶：12/28 0:00 JST（台灣 12/27 23:00），15:00 後網路票 ¥3,400\n禁帶三腳架與包包，Oakley 購物袋須先寄置物櫃",
          transit: "澀谷 Scramble Square 14F",
          cost: 3400,
          mapQuery: "SHIBUYA SKY Tokyo",
          lat: 35.6585,
          lng: 139.7022,
          done: false
        },
        {
          id: "d6-4",
          time: "18:30",
          title: "澀谷晚餐・返回淺草",
          category: "food",
          note: "輕鬆用餐錯開尖峰，搭銀座線直達回淺草",
          transit: "銀座線 澀谷 → 淺草（直達約 33 分）",
          cost: 2500,
          mapQuery: "Shibuya Station Tokyo",
          lat: 35.658,
          lng: 139.7016,
          done: false
        }
      ]
    },
    {
      id: 7,
      date: "1/12 (二)",
      shortTitle: "江之島",
      title: "江之島（已定案）",
      area: "湘南 · 江之島（2 人行）",
      summary: "整天留給江之島海岸與神社，傍晚看日落，17:00–20:00 欣賞湘南の宝石冬季燈飾。",
      highlights: {
        photo: "江之島日落＋湘南の宝石",
        tip: "已定案；燈飾 17:00–20:00（約 ¥500）"
      },
      photo: "",
      stops: [
        {
          id: "d7-0",
          time: "09:15",
          title: "從 Mi-HOTEL ASAKUSA 出發",
          category: "stay",
          note: "前往江之島一日遊，晚上看完燈飾才回，帶好保暖衣物與行動電源",
          transit: "步行至淺草站（約 10–15 分，估計）",
          cost: 0,
          mapQuery: "Mi-HOTEL ASAKUSA 東京都台東区千束1-15-5",
          lat: 35.7187,
          lng: 139.7922,
          done: false
        },
        {
          id: "d7-1",
          time: "09:30",
          title: "出發前往江之島",
          category: "transit",
          note: "輕鬆出門搭電車前往，交通票券與景點票價出發前再確認\n新宿出發約 65–75 分；快速急行免劃位，浪漫特快要先訂：https://www.odakyu.jp/tc/romancecar/",
          transit: "小田急 淺草 → 片瀨江之島（新宿轉車）",
          cost: 1800,
          mapQuery: "Katase-Enoshima Station Kanagawa",
          lat: 35.3089,
          lng: 139.4815,
          done: false
        },
        {
          id: "d7-2",
          time: "11:30",
          title: "江之島海岸・江島神社散步",
          category: "sight",
          note: "白天江之島慢遊：老街海鮮午餐、參拜神社、海岸取景",
          transit: "片瀨江之島站步行登島",
          cost: 3000,
          mapQuery: "Enoshima Shrine Kanagawa",
          lat: 35.2999,
          lng: 139.48,
          done: false
        },
        {
          id: "d7-3",
          time: "17:00",
          title: "湘南の宝石冬季燈飾",
          category: "sight",
          note: "期間 2026/12/1–2027/2/28，平日點燈 17:00–20:00；夜間入苑 ¥500（上 Sea Candle 展望燈塔另計）\n1/12 江之島日落 16:50，傍晚拍完日落接續燈飾夜景（海邊風大注意保暖）",
          transit: "Samuel Cocking 苑 / Sea Candle",
          cost: 500,
          mapQuery: "Enoshima Samuel Cocking Garden Kanagawa",
          lat: 35.2998,
          lng: 139.4787,
          done: false
        },
        {
          id: "d7-4",
          time: "20:00",
          title: "返回淺草",
          category: "transit",
          note: "搭車返回 Mi-HOTEL，整理最後一晚行李與免稅戰利品\n燈飾結束後班距較長，先查好小田急回新宿的末班",
          transit: "小田急 片瀨江之島 → 淺草（新宿轉車）",
          cost: 1800,
          mapQuery: "Asakusa Station Tokyo",
          lat: 35.712,
          lng: 139.7982,
          done: false
        }
      ]
    },
    {
      id: 8,
      date: "1/13 (三)",
      shortTitle: "回台灣",
      title: "回台灣",
      area: "淺草 → 成田 T2 → 台北桃園 T1",
      summary: "約 9:30 從淺草搭都營淺草線直達成田 T2，預留報到時間，搭星宇 JX801 返家。",
      highlights: {
        tip: "9:30 淺草出發直達成田 T2；JX801 13:45 起飛"
      },
      photo: "",
      stops: [
        {
          id: "d8-1",
          time: "09:00",
          title: "Mi-HOTEL 退房・檢查行李",
          category: "stay",
          note: "確認護照與待退稅商品（消耗品未在日本境內拆用，方便機場海關查驗）\nSony a7C II、相機鋰電池與行動電源隨身登機",
          transit: "Mi-HOTEL ASAKUSA",
          cost: 0,
          mapQuery: "Mi-HOTEL ASAKUSA 東京都台東区千束1-15-5",
          lat: 35.7187,
          lng: 139.7922,
          done: false
        },
        {
          id: "d8-2",
          time: "09:30",
          title: "淺草搭都營淺草線直達成田 T2",
          category: "transit",
          note: "直達車程約 1 小時，出發前再確認當日直達車班次時刻\n直達車約每 40 分一班：https://www.kotsu.metro.tokyo.jp/subway/timetable/asakusa/A18.html",
          transit: "都營淺草線直達 淺草 → 成田機場 T2",
          cost: 1380,
          mapQuery: "Narita International Airport Terminal 2",
          lat: 35.7119,
          lng: 139.7976,
          done: false
        },
        {
          id: "d8-3",
          time: "11:00",
          title: "成田 T2 報到・託運",
          category: "transit",
          note: "2026/11 免稅新制：離境前先於海關免稅機台刷護照辦理退稅（綠燈完成／紅燈查驗）\n預留充裕時間報到、過安檢與機場免稅伴手禮採買",
          transit: "成田機場第 2 航廈",
          cost: 3000,
          mapQuery: "Narita International Airport Terminal 2",
          lat: 35.772,
          lng: 140.3863,
          done: false
        },
        {
          id: "d8-4",
          time: "13:45",
          title: "星宇 JX801 起飛返台",
          category: "transit",
          note: "13:45 成田 T2 起飛 → 16:50 抵達台北桃園 T1（約 4 小時 5 分）",
          transit: "星宇航空 JX801（已確認機位）",
          cost: 0,
          mapQuery: "Taoyuan International Airport Terminal 1",
          done: false
        }
      ]
    }
  ],
  expenses: [
    { id: "e1", name: "星宇來回機票 JX804 / JX801（估計，可自行修改）", category: "機票住宿", jpy: 65000 },
    { id: "e2", name: "新宿 NUTS（2晚）＋河口湖 HAOSTAY（1晚）（估計）", category: "機票住宿", jpy: 35000 },
    { id: "e3", name: "Mi-HOTEL ASAKUSA 淺草 4 晚（已確認 NT$9,735）", category: "機票住宿", jpy: 45280 },
    { id: "e4", name: "Suica 市區電車與巴士預估", category: "交通", jpy: 10000 }
  ],
  checklist: [
    { id: "c1", category: "行前待辦", text: "確認 1/8 新宿→河口湖去程巴士（12/8 已開賣）；並查 1/9 河口湖→秋葉原直達巴士 1 月時刻表與訂票（Fuji Express / VIP Liner）", done: false },
    { id: "c2", category: "行前待辦", text: "12/28 0:00 JST（台灣 12/27 23:00）搶 1/11 澀谷 Sky 日落時段（14 天前開賣，15:00 後網路票 ¥3,400）", due: "2026-12-27", dueTime: "23:00", done: false },
    { id: "c3", category: "行前待辦", text: "已查證 Mi-HOTEL ASAKUSA 入住時間（16:00–00:00 入住／11:00 退房，無電梯、自助入住須事前告知抵達時間）", done: true },
    { id: "c4", category: "行前待辦", text: "已查證新宿 CITY HOTEL N.U.T.S 地址（東京都新宿区新宿 1-16-5，新宿御苑前站 3 號口步行 2–3 分，至歌舞伎町約 10–15 分）", done: true },
    { id: "c5", category: "行前待辦", text: "確認河口湖 HAOSTAY 確切分館位置（對照訂房信：船津 251-4 本館或河口 2793 美術館前館）", done: false },
    { id: "c6", category: "行前待辦", text: "決定 1/9 是否改走長崎公園拍日出（步行約 20–30 分估計）或大池公園", done: false },
    { id: "c7", category: "行前待辦", text: "已查證 2026/11 日本免稅新制（先付後退）、SHIBUYA SKY／湘南の宝石票價、門市時間與各日日出日落", done: true },
    { id: "c8", category: "證件與票券", text: "護照正本（辦理鬼塚虎／Diptyque／Oakley／藥妝免稅必備）", done: true },
    { id: "c9", category: "證件與票券", text: "星宇 JX804／JX801 機位確認 & Mi-HOTEL 淺草 4 晚確認信", done: true },
    { id: "c10", category: "證件與票券", text: "Visit Japan Web 線上填寫並截圖 QR Code", done: false },
    { id: "c11", category: "證件與票券", text: "海外刷卡高回饋信用卡與適量日圓現金（築地、江之島、巴士備用）", done: false },
    { id: "c12", category: "攝影與 3C", text: "Sony a7C II + Tamron 28-75mm、記憶卡與鏡頭清潔組", done: false },
    { id: "c13", category: "攝影與 3C", text: "相機備用電池多顆（河口湖零下掉電快，務必放外套內袋保暖）", done: false },
    { id: "c14", category: "攝影與 3C", text: "行動電源（務必隨身登機，不可託運）與相機充電線", done: false },
    { id: "c15", category: "攝影與 3C", text: "日本 eSIM／漫遊開通 & Apple Wallet 綁定 Suica 交通卡", done: false },
    { id: "c16", category: "冬日衣物與日常", text: "河口湖零下防寒：羽絨外套、發熱衣、毛帽、好按快門的防風手套、暖暖包", done: false },
    { id: "c17", category: "冬日衣物與日常", text: "好走保暖步行鞋（1/7 戰利品需自扛去河口湖，輕便打包）", done: false },
    { id: "c18", category: "冬日衣物與日常", text: "摺疊購物袋、個人常備藥、護唇膏與保濕乳液（日本冬天乾燥）", done: false }
  ],
  phrases: [
    { jp: "すみません、荷物を預かってもらえますか？", romaji: "Sumimasen, nimotsu o azukatte moraemasu ka?", zh: "不好意思，請問可以寄放行李嗎？" },
    { jp: "すみません、これをお願いします。", romaji: "Sumimasen, kore o onegaishimasu.", zh: "不好意思，請給我這個。" },
    { jp: "お会計をお願いします。", romaji: "Okaikei o onegaishimasu.", zh: "麻煩結帳。" },
    { jp: "免税はできますか？", romaji: "Menzei wa dekimasu ka?", zh: "請問可以退稅嗎？" },
    { jp: "クレジットカードは使えますか？", romaji: "Kurejitto kādo wa tsukaemasu ka?", zh: "請問可以刷卡嗎？" },
    { jp: "袋はいりません。", romaji: "Fukuro wa irimasen.", zh: "不需要塑膠袋。" }
  ],
  // 旅途實際記帳＋分帳：成員名稱可在「旅費換算」頁自行修改
  ledger: {
    members: [
      { id: "m1", name: "我" },
      { id: "m2", name: "旅伴 A" },
      { id: "m3", name: "旅伴 B" },
      { id: "m4", name: "旅伴 C" }
    ],
    entries: []
  },
  // 實用資訊 page: each card is editable by long-press (kind "phrases" lists state.phrases)
  essentials: [
    {
      "id": "ess-emergency",
      "title": "緊急・退稅",
      "short": "緊急",
      "tag": "點擊直撥",
      "dials": [
        {
          "label": "警察",
          "number": "110",
          "urgent": true
        },
        {
          "label": "救護・火警",
          "number": "119",
          "urgent": true
        },
        {
          "label": "駐日代表處",
          "number": "080-1009-7179",
          "urgent": false
        },
        {
          "label": "多語醫療",
          "number": "050-3816-2787",
          "urgent": false
        }
      ],
      "rows": [
        {
          "k": "免稅新制",
          "v": "滿 ¥5,000 出示護照正本・先付後退，離境機場機台刷護照退稅"
        },
        {
          "k": "交通卡",
          "v": "iPhone 錢包綁 Suica 設快速交通卡"
        }
      ]
    },
    {
      "id": "ess-transit",
      "title": "交通轉乘",
      "short": "交通",
      "tag": "大眾運輸＋巴士",
      "moves": true
    },
    {
      "id": "ess-stay",
      "title": "住宿・搶票",
      "short": "住宿",
      "tag": "入住／退房",
      "stays": true, // the hotels above are listed automatically
      "rows": [
        {
          "k": "搶票時程",
          "v": "12/27 23:00 搶 1/11 澀谷 Sky 日落票（¥3,400）"
        }
      ]
    },
    {
      "id": "ess-photo",
      "title": "攝影拍點",
      "short": "攝影",
      "tag": "a7C II · 28–75mm",
      "rows": [
        {
          "k": "市區",
          "v": "歌舞伎町夜景 · 明治神宮早拍 · 表參道 · 雷門早拍"
        },
        {
          "k": "富士山",
          "v": "1/8 北岸日落 16:48 · 1/9 大池公園日出 06:55 · 忍野八海"
        },
        {
          "k": "日落夜景",
          "v": "1/11 澀谷 Sky 16:47（禁腳架包）· 1/12 江之島 16:50"
        },
        {
          "k": "低溫提醒",
          "v": "75mm 壓縮富士山 · 備用電池放外套內袋保暖"
        }
      ]
    },
    {
      "id": "ess-shop",
      "title": "購物門市",
      "short": "購物",
      "tag": "含備案店",
      "rows": [
        {
          "k": "Onitsuka",
          "v": "表參道 11–20（備：銀座 / 新宿旗艦）"
        },
        {
          "k": "Diptyque",
          "v": "表參道 11–20（備：銀座三越 1F / 伊勢丹新宿 1F）"
        },
        {
          "k": "Oakley",
          "v": "澀谷 11–21（可刺繡・進 Sky 前寄置物櫃）"
        },
        {
          "k": "藥妝",
          "v": "1/10 上野阿美橫丁集中採買"
        }
      ]
    },
    {
      "id": "ess-phrases",
      "title": "實用日語卡",
      "short": "日語",
      "tag": "點擊放大出示",
      "kind": "phrases"
    }
  ]
};
