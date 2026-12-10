/* ==========================================================================
   Tokyo 8 Days — Curated Default Trip Data
   ========================================================================== */

window.DEFAULT_TRIP_DATA = {
  meta: {
    title: "東京、八日間。",
    subtitle: "從表參道晨光到河口湖遠景，為這趟八天七夜的東京旅程保留最純粹的步調。",
    dateRange: "2026 / 04 / 12 — 04 / 19",
    travelers: "2 位旅伴",
    exchangeRate: 0.215,
    budgetCapJpy: 380000,
    flight: {
      outbound: "TPE 08:50 → NRT 13:10",
      inbound: "NRT 17:40 → TPE 20:30",
      note: "星宇航空 JX802 / JX803 · 提前 2.5 小時抵達桃園機場第一航廈"
    },
    hotel: {
      name: "BELLUSTAR TOKYO / 新宿周邊飯店",
      address: "東京都新宿區歌舞伎町 1-29-1（JR 新宿站步行 7 分鐘）",
      checkIn: "15:00 入住 · 11:00 退房 · 連住 7 晚"
    }
  },
  days: [
    {
      id: 1,
      shortTitle: "抵達・新宿",
      title: "抵達東京與新宿夜色",
      area: "成田機場 · 新宿",
      summary: "搭上成田特快進城、放下行李後，用輕鬆的散步與第一碗拉麵開啟東京之旅。",
      photo: "",
      stops: [
        {
          id: "d1-1",
          time: "13:10",
          title: "抵達成田國際機場",
          category: "transit",
          note: "完成入境與領取行李，開通 eSIM 並於 Apple Wallet 確認 Suica 餘額。",
          transit: "搭乘 N'EX 成田特快直達新宿（約 80 分鐘）",
          cost: 3250,
          mapQuery: "Narita International Airport",
          done: false
        },
        {
          id: "d1-2",
          time: "15:30",
          title: "飯店 Check-in 與稍作休息",
          category: "stay",
          note: "放置行李、整理隨身小物，換上輕便步鞋準備出門。",
          transit: "JR 新宿站東口步行約 7 分鐘",
          cost: 0,
          mapQuery: "Shinjuku Station Tokyo",
          done: false
        },
        {
          id: "d1-3",
          time: "17:30",
          title: "東京都廳南展望室",
          category: "sight",
          note: "免費高空俯瞰東京黃昏與點燈天際線，天氣晴朗時還能遠眺富士山剪影。",
          transit: "大江戶線都廳前站直達",
          cost: 0,
          mapQuery: "Tokyo Metropolitan Government Building Observation Deck",
          done: false
        },
        {
          id: "d1-4",
          time: "19:30",
          title: "新宿拉麵與思出橫丁散步",
          category: "food",
          note: "品嚐濃厚豚骨或柚子鹽拉麵，餐後沿著昭和感十足的小巷感受夜東京。",
          transit: "新宿西口步行 5 分鐘",
          cost: 2800,
          mapQuery: "Omoide Yokocho Shinjuku",
          done: false
        }
      ]
    },
    {
      id: 2,
      shortTitle: "原宿・澀谷",
      title: "明治神宮晨林、表參道與澀谷高空",
      area: "原宿 · 表參道 · 澀谷",
      summary: "早晨走進城市裡的靜謐森林，午後穿梭表參道設計選物，在 SHIBUYA SKY 迎接日落。",
      photo: "assets/tokyo-shrine.jpg",
      stops: [
        {
          id: "d2-1",
          time: "09:00",
          title: "明治神宮晨間參拜",
          category: "sight",
          note: "趁上午人潮尚未湧入，沿著參道杉木林慢慢走進主殿，空氣格外清澈。",
          transit: "JR 山手線至原宿站步行 3 分鐘",
          cost: 500,
          mapQuery: "Meiji Jingu Tokyo",
          done: false
        },
        {
          id: "d2-2",
          time: "11:30",
          title: "表參道建築與咖啡早午餐",
          category: "food",
          note: "順遊表參道之丘與貓街巷弄，安排一杯手沖精品咖啡與舒芙蕾鬆餅。",
          transit: "由原宿步行沿表參道散步約 12 分鐘",
          cost: 3600,
          mapQuery: "Omotesando Hills Tokyo",
          done: false
        },
        {
          id: "d2-3",
          time: "14:30",
          title: "表參道・澀谷選物與 Apple 表參道",
          category: "shop",
          note: "逛逛簡約設計品牌、玻璃建築 Apple Store 與澀谷 PARCO。",
          transit: "表參道步行或銀座線至澀谷站",
          cost: 12000,
          mapQuery: "Apple Omotesando Tokyo",
          done: false
        },
        {
          id: "d2-4",
          time: "17:20",
          title: "SHIBUYA SKY 日落展望台",
          category: "sight",
          note: "提前 4 週預約日落時段門票，360 度露天視野欣賞澀谷十字路口與華燈初上。",
          transit: "澀谷 Scramble Square 14F 入場",
          cost: 2500,
          mapQuery: "SHIBUYA SKY Tokyo",
          done: false
        },
        {
          id: "d2-5",
          time: "20:00",
          title: "澀谷燒肉晚餐",
          category: "food",
          note: "預訂高評價和牛燒肉，輕鬆結束第二天的城市漫步。",
          transit: "澀谷站周邊步行 6 分鐘",
          cost: 9500,
          mapQuery: "Shibuya Station Tokyo",
          done: false
        }
      ]
    },
    {
      id: 3,
      shortTitle: "淺草・晴空塔",
      title: "淺草下町、隅田川與谷中夕陽",
      area: "淺草 · 晴空塔 · 谷中銀座",
      summary: "感受東京老城區的靜與慢，從淺草寺、河畔步道一路散步到懷舊的谷中銀座。",
      photo: "",
      stops: [
        {
          id: "d3-1",
          time: "08:30",
          title: "淺草寺與仲見世通",
          category: "sight",
          note: "九點前抵達雷門能拍到相對純淨的街景，順路品嚐現烤人形燒與抹茶。",
          transit: "銀座線或淺草線至淺草站",
          cost: 1200,
          mapQuery: "Senso-ji Temple Tokyo",
          done: false
        },
        {
          id: "d3-2",
          time: "11:30",
          title: "隅田川步道與淺草午餐",
          category: "food",
          note: "享用百年天婦羅或壽喜燒老店，飯後經由 SUMIDA RIVER WALK 跨河散步。",
          transit: "淺草寺步行約 8 分鐘",
          cost: 4200,
          mapQuery: "Sumida River Walk Tokyo",
          done: false
        },
        {
          id: "d3-3",
          time: "14:00",
          title: "東京晴空塔與晴空街道",
          category: "shop",
          note: "逛逛東京伴手禮與特色選物店，視天氣決定是否登塔。",
          transit: "由隅田川步道步行約 15 分鐘",
          cost: 5500,
          mapQuery: "Tokyo Skytree",
          done: false
        },
        {
          id: "d3-4",
          time: "17:00",
          title: "谷中銀座夕陽階梯",
          category: "sight",
          note: "漫步在充滿生活感的商店街，邊逛小店邊看夕陽灑落在階梯上。",
          transit: "搭乘電車至日暮里站西口步行 5 分鐘",
          cost: 1500,
          mapQuery: "Yanaka Ginza Tokyo",
          done: false
        }
      ]
    },
    {
      id: 4,
      shortTitle: "銀座・鐵塔",
      title: "築地味蕾、銀座建築與東京鐵塔",
      area: "築地 · 銀座 · 麻布台",
      summary: "早上用新鮮海味喚醒味蕾，午後走進銀座極簡旗艦店，夜晚在麻布台與東京鐵塔收尾。",
      photo: "",
      stops: [
        {
          id: "d4-1",
          time: "08:30",
          title: "築地場外市場早午餐",
          category: "food",
          note: "玉子燒、海鮮丼與現烤干貝，建議攜帶少量日圓現金較為順手。",
          transit: "大江戶線築地市場站 A1 出口",
          cost: 3800,
          mapQuery: "Tsukiji Outer Market Tokyo",
          done: false
        },
        {
          id: "d4-2",
          time: "11:30",
          title: "銀座中央通、GINZA SIX 與無印良品旗艦店",
          category: "shop",
          note: "品味現代建築語彙與精選展覽空間，別忘了到 GINZA SIX 頂樓花園透透氣。",
          transit: "築地步行約 15 分鐘直達銀座",
          cost: 15000,
          mapQuery: "GINZA SIX Tokyo",
          done: false
        },
        {
          id: "d4-3",
          time: "15:30",
          title: "麻布台之丘 Azabudai Hills",
          category: "sight",
          note: "走訪 Thomas Heatherwick 設計的流線建築與綠意中庭，選一家甜點店小憩。",
          transit: "日比谷線神谷町站 5 號出口直結",
          cost: 2200,
          mapQuery: "Azabudai Hills Tokyo",
          done: false
        },
        {
          id: "d4-4",
          time: "18:30",
          title: "芝公園與東京鐵塔夜景",
          category: "sight",
          note: "在芝公園草坪與赤羽橋角度近距離欣賞溫暖橘紅的東京鐵塔燈光。",
          transit: "麻布台之丘步行約 12 分鐘",
          cost: 0,
          mapQuery: "Tokyo Tower Shiba Park",
          done: false
        }
      ]
    },
    {
      id: 5,
      shortTitle: "河口湖",
      title: "富士山與河口湖靜謐一日遊",
      area: "下吉田 · 河口湖",
      summary: "暫別都會節奏，乘著早晨特急列車前往河口湖，把一整天留給富士山與清澈湖面。",
      photo: "assets/tokyo-fuji.jpg",
      stops: [
        {
          id: "d5-1",
          time: "07:30",
          title: "JR 富士回遊特急出發",
          category: "transit",
          note: "建議提前於 JR-EAST 官網預訂指定席，右排或前段視野最舒心。",
          transit: "新宿站出發直達下吉田／河口湖（約 115 分鐘）",
          cost: 8260,
          mapQuery: "Kawaguchiko Station Japan",
          done: false
        },
        {
          id: "d5-2",
          time: "09:40",
          title: "新倉山淺間公園・忠靈塔",
          category: "sight",
          note: "拾級而上 398 階，將五重塔與雪冠富士山同框收入眼底。",
          transit: "下吉田站步行約 15 分鐘",
          cost: 0,
          mapQuery: "Arakurayama Sengen Park",
          done: false
        },
        {
          id: "d5-3",
          time: "12:30",
          title: "河口湖不動茶屋餺飥麵",
          category: "food",
          note: "品嚐山梨縣在地名物熱騰騰的蔬菜味噌餺飥麵，暖胃又滿足。",
          transit: "河口湖站對面或東戀路店",
          cost: 2200,
          mapQuery: "Houtou Fudou Kawaguchiko",
          done: false
        },
        {
          id: "d5-4",
          time: "14:30",
          title: "大石公園湖畔漫步與咖啡",
          category: "sight",
          note: "在湖岸步道悠閒賞景，品嚐季節霜淇淋後搭乘傍晚班次返回新宿。",
          transit: "河口湖周遊巴士紅線至終點站",
          cost: 1800,
          mapQuery: "Oishi Park Kawaguchiko",
          done: false
        }
      ]
    },
    {
      id: 6,
      shortTitle: "鎌倉・江之島",
      title: "湘南海岸、江之電與鎌倉古都",
      area: "鎌倉 · 江之島",
      summary: "搭上復古綠色江之電沿著海線慢行，在古寺、老街與湘南夕陽之間自由穿梭。",
      photo: "",
      stops: [
        {
          id: "d6-1",
          time: "09:00",
          title: "出發前往鎌倉",
          category: "transit",
          note: "可購買小田急「江之島−鎌倉周遊券」，一日無限次搭乘江之電。",
          transit: "新宿搭小田急或 JR 湘南新宿線（約 65 分鐘）",
          cost: 1640,
          mapQuery: "Kamakura Station Japan",
          done: false
        },
        {
          id: "d6-2",
          time: "10:30",
          title: "鎌倉大佛與長谷寺",
          category: "sight",
          note: "走訪高德院青銅大佛，再登上長谷寺見晴台遠眺由比濱海灣。",
          transit: "江之電長谷站步行 7 分鐘",
          cost: 1200,
          mapQuery: "Kotoku-in Kamakura Great Buddha",
          done: false
        },
        {
          id: "d6-3",
          time: "13:00",
          title: "小町通午餐與咖啡小店",
          category: "food",
          note: "品嚐吻仔魚丼與抹茶甜點，順路逛逛職人器皿與手帕小店。",
          transit: "鎌倉站東口步行 2 分鐘",
          cost: 3200,
          mapQuery: "Komachi Street Kamakura",
          done: false
        },
        {
          id: "d6-4",
          time: "15:30",
          title: "鎌倉高校前平交道與江之島日落",
          category: "sight",
          note: "沿海岸線拍下經典鐵道海景，傍晚登上江之島看海天一色的金黃日落。",
          transit: "江之電鎌倉高校前站 → 江之島站",
          cost: 1500,
          mapQuery: "Enoshima Island Kanagawa",
          done: false
        }
      ]
    },
    {
      id: 7,
      shortTitle: "代官山・中目黑",
      title: "風格街區、質感書店與六本木之夜",
      area: "中目黑 · 代官山 · 下北澤 · 六本木",
      summary: "把倒數第二天留給東京最有生活感的街區：烘焙工坊、蔦屋書店、古著小巷與美術館夜景。",
      photo: "",
      stops: [
        {
          id: "d7-1",
          time: "09:30",
          title: "星巴克臻選東京烘焙工坊",
          category: "food",
          note: "由隈研吾設計的四層樓空間，早晨來杯現場烘焙手沖與可頌特別愜意。",
          transit: "中目黑站沿目黑川步行 12 分鐘",
          cost: 2400,
          mapQuery: "Starbucks Reserve Roastery Tokyo",
          done: false
        },
        {
          id: "d7-2",
          time: "12:00",
          title: "代官山蔦屋書店與建築選物",
          category: "shop",
          note: "在綠樹環繞的 T-SITE 逛設計書籍、黑膠唱片與質感生活道具。",
          transit: "由中目黑步行約 15 分鐘至代官山",
          cost: 6000,
          mapQuery: "Daikanyama T-Site Tokyo",
          done: false
        },
        {
          id: "d7-3",
          time: "15:00",
          title: "下北澤古著街區與香料咖哩",
          category: "food",
          note: "探索獨立黑膠、古著與質感小咖啡館，傍晚吃一盤招牌湯咖哩。",
          transit: "井之頭線至下北澤站",
          cost: 4800,
          mapQuery: "Shimokitazawa Tokyo",
          done: false
        },
        {
          id: "d7-4",
          time: "19:30",
          title: "六本木之丘森美術館與展望台",
          category: "sight",
          note: "欣賞當代藝術展覽並眺望東京最後一個完整夜晚的璀璨市景。",
          transit: "日比谷線六本木站 1C 出口直達",
          cost: 2200,
          mapQuery: "Mori Art Museum Roppongi",
          done: false
        }
      ]
    },
    {
      id: 8,
      shortTitle: "採買・返程",
      title: "東京車站伴手禮與從容返家",
      area: "東京車站 · 成田機場",
      summary: "不趕行程的最後一日，收好伴手禮、整理免稅單據，從容搭上機場特快返家。",
      photo: "",
      stops: [
        {
          id: "d8-1",
          time: "10:00",
          title: "退房並寄放行李",
          category: "stay",
          note: "確認護照、退稅商品未拆封與充電器皆已收妥。",
          transit: "前往東京車站使用大型置物櫃",
          cost: 900,
          mapQuery: "Tokyo Station",
          done: false
        },
        {
          id: "d8-2",
          time: "11:00",
          title: "東京車站一番街與丸之內伴手禮採買",
          category: "shop",
          note: "一次購足 New York Perfect Cheese、Press Butter Sand 與限定禮盒。",
          transit: "JR 東京車站八重洲口／丸之內站前廣場",
          cost: 12000,
          mapQuery: "Tokyo Character Street Tokyo Station",
          done: false
        },
        {
          id: "d8-3",
          time: "14:00",
          title: "搭乘 N'EX 前往成田機場",
          category: "transit",
          note: "預留充裕時間辦理託運、過安檢與逛機場免稅店。",
          transit: "東京車站地下月台直達（約 55 分鐘）",
          cost: 3070,
          mapQuery: "Narita International Airport Terminal 2",
          done: false
        },
        {
          id: "d8-4",
          time: "17:40",
          title: "搭機返回台北",
          category: "transit",
          note: "帶著滿滿的照片與回憶，平安返家。",
          transit: "JX803 · 預計 20:30 抵達桃園國際機場",
          cost: 0,
          mapQuery: "Taoyuan International Airport",
          done: false
        }
      ]
    }
  ],
  expenses: [
    { id: "e1", name: "來回機票（含託運行李）", category: "機票住宿", jpy: 72000 },
    { id: "e2", name: "東京 7 晚飯店住宿", category: "機票住宿", jpy: 112000 },
    { id: "e3", name: "Suica 儲值與機場特快", category: "交通", jpy: 16500 },
    { id: "e4", name: "SHIBUYA SKY 與美術館門票", category: "門票體驗", jpy: 6800 }
  ],
  checklist: [
    { id: "c1", category: "證件與票券", text: "護照正本（確認效期大於 6 個月）", done: true },
    { id: "c2", category: "證件與票券", text: "Visit Japan Web 線上填寫並截圖 QR Code", done: false },
    { id: "c3", category: "證件與票券", text: "海外刷卡高回饋信用卡（2 張備用）與日圓現金", done: false },
    { id: "c4", category: "證件與票券", text: "SHIBUYA SKY / 富士回遊預約確認信", done: false },
    { id: "c5", category: "衣物穿搭", text: "好走耐穿的步行鞋（每日約 15,000 步）", done: false },
    { id: "c6", category: "衣物穿搭", text: "防風輕薄外套（河口湖與夜晚海邊溫差大）", done: false },
    { id: "c7", category: "衣物穿搭", text: "摺疊輕量晴雨傘與環保購物袋", done: false },
    { id: "c8", category: "3C 與網路", text: "日本 eSIM 或漫遊方案提前開通", done: false },
    { id: "c9", category: "3C 與網路", text: "行動電源（務必隨身登機，不可託運）", done: false },
    { id: "c10", category: "3C 與網路", text: "Apple Wallet 綁定 Suica 交通卡", done: true },
    { id: "c11", category: "藥品與日常", text: "個人常備藥、腸胃藥與休足時間", done: false },
    { id: "c12", category: "藥品與日常", text: "護唇膏、護手霜（日本室內暖氣偏乾）", done: false }
  ],
  phrases: [
    { jp: "すみません、これをお願いします。", romaji: "Sumimasen, kore o onegaishimasu.", zh: "不好意思，請給我這個。" },
    { jp: "お会計をお願いします。", romaji: "Okaikei o onegaishimasu.", zh: "麻煩結帳。" },
    { jp: "免税はできますか？", romaji: "Menzei wa dekimasu ka?", zh: "請問可以退稅嗎？" },
    { jp: "クレジットカードは使えますか？", romaji: "Kurejitto kādo wa tsukaemasu ka?", zh: "請問可以刷卡嗎？" },
    { jp: "袋はいりません。", romaji: "Fukuro wa irimasen.", zh: "不需要塑膠袋。" }
  ]
};
