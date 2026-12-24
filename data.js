/* ==========================================================================
   What every trip to Japan starts with: emergency numbers, tax refund notes and
   phrases. Trips themselves are never kept here; they live on the user's own
   device and in their own account.
   ========================================================================== */

window.STARTER_DATA = {
  "essentials": [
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
      "id": "ess-phrases",
      "title": "實用日語卡",
      "short": "日語",
      "tag": "點擊放大出示",
      "kind": "phrases"
    }
  ],
  "phrases": [
    {
      "jp": "すみません、荷物を預かってもらえますか？",
      "romaji": "Sumimasen, nimotsu o azukatte moraemasu ka?",
      "zh": "不好意思，請問可以寄放行李嗎？"
    },
    {
      "jp": "すみません、これをお願いします。",
      "romaji": "Sumimasen, kore o onegaishimasu.",
      "zh": "不好意思，請給我這個。"
    },
    {
      "jp": "お会計をお願いします。",
      "romaji": "Okaikei o onegaishimasu.",
      "zh": "麻煩結帳。"
    },
    {
      "jp": "免税はできますか？",
      "romaji": "Menzei wa dekimasu ka?",
      "zh": "請問可以退稅嗎？"
    },
    {
      "jp": "クレジットカードは使えますか？",
      "romaji": "Kurejitto kādo wa tsukaemasu ka?",
      "zh": "請問可以刷卡嗎？"
    },
    {
      "jp": "袋はいりません。",
      "romaji": "Fukuro wa irimasen.",
      "zh": "不需要塑膠袋。"
    }
  ]
};
