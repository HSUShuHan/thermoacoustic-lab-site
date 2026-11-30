// 115-1 實驗作業題目與個人化參數，內容對應兩份實驗作業說明頁的題卡。
// N = 學號末兩碼（00–99），d = 學號末一碼。param(N, d) 回傳顯示給學生的指定值。

const half = (N) => Math.floor(N / 2);

export const TOPICS = {
  dynamics: [
    { group: "Tracker 影片分析組", items: [
      ["A1", "彈跳球恢復係數", "球、捲尺", (N) => `釋放高度 h₀ = 100 + ${N} = ${100 + N} cm`],
      ["A2", "拋體運動", "球、捲尺", (N) => `拋出點離地高度 = 60 + ${N}÷2 取整 = ${60 + half(N)} cm（現場受限時以實測值回報）`],
      ["A3", "斜面滑塊", "木板、盒子", (N, d) => `起始斜角 θ = 20° + ${d}° = ${20 + d}°（滑不動可加大角度，記錄實際 θ）`],
      ["A4", "桌面滑行減速", "橡皮擦、捲尺", (N) => `起點標記距離桌邊 50 + ${N} = ${50 + N} cm`],
      ["A5", "滾動競賽", "實心柱、厚壁管、球", (N, d) => `斜角 θ = 10° + ${d}° = ${10 + d}°`],
      ["A6", "溜溜球下降", "溜溜球", () => "下降高度取繩長；繩長與球體尺寸實測回報"],
      ["A7", "影片單擺", "細繩、重物", (N) => `擺長 L = 60 + ${N} = ${60 + N} cm（量至擺錘質心）`],
      ["A8", "水平圓周運動", "細繩、小物、慢動作", (N, d) => `繩長 = 40 + ${d}×2 = ${40 + 2 * d} cm`],
      ["A9", "硬幣二維碰撞", "硬幣、慢動作", (N, d) => `入射幣起點距撞擊點 = 20 + ${d} = ${20 + d} cm`],
      ["A10", "阿特伍德機", "小滑輪、繩、寶特瓶", (N) => `最小質量差 = 100 + ${N} = ${100 + N} g（另兩組自訂遞增）`],
    ]},
    { group: "phyphox 感測器組", items: [
      ["B1", "手機單擺", "細繩、布袋", (N) => `最長擺長 = 60 + ${N} = ${60 + N} cm（另兩種自訂）`],
      ["B2", "電梯動力學", "電梯", (N, d) => `連續搭乘樓層數 = 4 + ${d}÷3 取整 = ${4 + Math.floor(d / 3)} 層`],
      ["B3", "橡皮筋振盪", "橡皮筋數條", (N, d) => `橡皮筋條數：末一碼 ${d} 為${d % 2 ? "奇數 → 2" : "偶數 → 3"} 條（並聯）`],
      ["B4", "聲學碼表自由落體", "硬物、硬地", (N) => `最大落下高度 = 100 + ${N} = ${100 + N} cm（另兩種較低高度自訂）`],
      ["B5", "腳踏車輪減速", "腳踏車、磁鐵", () => "輪徑與輪質量實測回報；初始轉速自然"],
      ["B6", "離心加速度", "沙拉脫水器", (N, d) => `每段轉速持續 10 + ${d} = ${10 + d} 秒；感測器半徑 r 實測回報`],
      ["B7", "聲學彈跳恢復係數", "球、硬地", (N) => `釋放高度 h₀ = 100 + ${N} = ${100 + N} cm`],
      ["B8", "旋轉椅角動量", "旋轉椅、寶特瓶", (N) => `兩瓶各裝 300 + ${N}×2 = ${300 + 2 * N} mL`],
    ]},
  ],
  thermodynamics: [
    { group: "A 組：免溫度計", items: [
      ["A1", "快煮壺量蒸發潛熱", "快煮壺、電子秤", (N) => `沸騰後持續計時 Δt = 240 + ${N} = ${240 + N} 秒`],
      ["A2", "封閉氣柱查理定律", "細管、液滴、水浴", (N, d) => `氣柱初始長度（室溫）= 60 + ${d}×3 = ${60 + 3 * d} mm`],
      ["A3", "針筒波以耳定律", "針筒、寶特瓶砝碼", (N) => `第一個砝碼質量 = 500 + ${N}×10 = ${500 + 10 * N} g`],
      ["A4", "樓梯氣壓計", "手機 phyphox", (N, d) => `連續樓層數 = 4 + ${d}÷3 取整 = ${4 + Math.floor(d / 3)} 層`],
      ["A5", "自製 U 型管壓力計", "軟管、尺", (N, d) => `初始液柱高度 = 15 + ${d} = ${15 + d} cm`],
      ["A6", "空氣的重量與密度", "球、打氣筒、胎壓計、0.1 g 秤", (N) => `打氣次數 = 20 + ${N} = ${20 + N} 下（記錄打氣筒規格）`],
    ]},
    { group: "B 組：需廚房數位溫度計", items: [
      ["B1", "冷熱水混合與熵產生", "溫度計、電子秤", (N) => `熱水質量 = 200 + ${N} = ${200 + N} g`],
      ["B2", "冰的熔化熱", "冰塊、電子秤", (N, d) => `冰塊質量 ≈ 50 + ${d}×5 = ${50 + 5 * d} g`],
      ["B3", "冷卻曲線與熵變", "熱水、計時器", (N) => `水量 = 200 + ${N} = ${200 + N} g`],
      ["B4", "快煮壺量水的比熱", "快煮壺、電子秤", (N) => `第一組水量 = 500 + ${N}×5 = ${500 + 5 * N} g；第二組取其一半（不得低於最低水位線）`],
      ["B5", "翻轉落沙焦耳實驗", "長管、沙、溫度計", (N) => `翻轉次數 n = 100 + ${N}×2 = ${100 + 2 * N} 次；管長實測回報`],
      ["B6", "鋁罐壓扁與飽和蒸氣壓", "鋁罐、夾子、冷水", (N, d) => `罐內水量 = 20 + ${d}×2 = ${20 + 2 * d} mL`],
      ["B7", "冰加鹽的最低溫", "冰、鹽", (N, d) => `第一組鹽量 = 50 + ${d}×10 = ${50 + 10 * d} g`],
      ["B8", "虹吸壺：含空氣的壓力平衡", "虹吸壺、溫度計", (N) => `下壺初始水量 = 300 + ${N}×2 = ${300 + 2 * N} mL`],
    ]},
    { group: "C 組：乾度專題", items: [
      ["C1", "蒸汽乾度冷凝量熱（進階）", "矽膠管、溫度計", (N) => `冷水質量 = 300 + ${N} = ${300 + N} g`],
      ["C2", "透明打火機飽和混合物", "打火機、尺", (N, d) => `觀察溫度點：冰水浴、室溫、${d % 2 ? "手溫（末一碼奇數）" : "約 40°C 溫水浴（末一碼偶數）"}`],
      ["C3", "冰沙含冰率", "冰沙、溫度計", (N) => `溫水質量 = 300 + ${N} = ${300 + N} g`],
      ["C4", "滾水空隙率（挑戰）", "透明壺、慢動作", (N) => `水量 = 500 + ${N}×5 = ${500 + 5 * N} g`],
    ]},
    { group: "D 組：開放系統與第二定律", items: [
      ["D1", "吹風機穩流能量平衡", "吹風機、垃圾袋", () => "垃圾袋容量規格回報；強、弱兩檔皆測"],
      ["D2", "實測冰箱 COP 與卡諾上限", "溫度計、phyphox、水瓶", (N) => `水瓶總質量 = 2000 + ${N}×10 = ${2000 + 10 * N} g（斷電回溫限 1 小時內）`],
      ["D3", "溫差發電片熱機（進階）", "TEG、萬用表（自費）", (N, d) => `熱水初溫 = 60 + ${d}×2 = ${60 + 2 * d}°C`],
    ]},
  ],
};

// 英文版：組名依 TOPICS 的順序；各題 [title, gear, param]，參數公式與中文版相同。
const odd = (d) => d % 2 === 1;
export const TOPICS_EN = {
  dynamics: {
    groups: ["Tracker video analysis", "phyphox sensors"],
    A1: ["Coefficient of restitution of a bouncing ball", "ball, tape measure", (N) => `Release height h₀ = 100 + ${N} = ${100 + N} cm`],
    A2: ["Projectile motion", "ball, tape measure", (N) => `Launch height above the floor = 60 + floor(${N}÷2) = ${60 + half(N)} cm (if space is limited, report the measured value)`],
    A3: ["Block sliding down an incline", "board, box", (N, d) => `Initial angle θ = 20° + ${d}° = ${20 + d}° (if it will not slide, increase the angle and record the actual θ)`],
    A4: ["Sliding deceleration on a table", "eraser, tape measure", (N) => `Start mark 50 + ${N} = ${50 + N} cm from the table edge`],
    A5: ["Rolling race", "solid cylinder, thick-walled tube, ball", (N, d) => `Incline angle θ = 10° + ${d}° = ${10 + d}°`],
    A6: ["Yo-yo descent", "yo-yo", () => "Drop height = string length; measure and report the string length and yo-yo dimensions"],
    A7: ["Pendulum by video", "string, weight", (N) => `Length L = 60 + ${N} = ${60 + N} cm (measured to the bob's center of mass)`],
    A8: ["Horizontal circular motion", "string, small object, slow-motion video", (N, d) => `String length = 40 + ${d}×2 = ${40 + 2 * d} cm`],
    A9: ["Two-dimensional coin collision", "coins, slow-motion video", (N, d) => `Incoming coin starts 20 + ${d} = ${20 + d} cm from the impact point`],
    A10: ["Atwood machine", "small pulley, string, plastic bottles", (N) => `Smallest mass difference = 100 + ${N} = ${100 + N} g (choose two larger ones yourself)`],
    B1: ["Phone pendulum", "string, cloth bag", (N) => `Longest length = 60 + ${N} = ${60 + N} cm (choose two others yourself)`],
    B2: ["Elevator dynamics", "elevator", (N, d) => `Floors in one ride = 4 + floor(${d}÷3) = ${4 + Math.floor(d / 3)}`],
    B3: ["Rubber-band oscillator", "several rubber bands", (N, d) => `Rubber bands in parallel: last digit ${d} is ${odd(d) ? "odd → 2" : "even → 3"} bands`],
    B4: ["Free fall timed by an acoustic stopwatch", "hard object, hard floor", (N) => `Largest drop height = 100 + ${N} = ${100 + N} cm (choose two lower heights yourself)`],
    B5: ["Bicycle wheel spin-down", "bicycle, magnet", () => "Measure and report the wheel diameter and mass; any initial spin rate"],
    B6: ["Centripetal acceleration", "salad spinner", (N, d) => `Hold each speed for 10 + ${d} = ${10 + d} s; measure and report the sensor radius r`],
    B7: ["Coefficient of restitution by sound", "ball, hard floor", (N) => `Release height h₀ = 100 + ${N} = ${100 + N} cm`],
    B8: ["Angular momentum on a swivel chair", "swivel chair, plastic bottles", (N) => `Fill each of the two bottles with 300 + ${N}×2 = ${300 + 2 * N} mL`],
  },
  thermodynamics: {
    groups: ["Group A: no thermometer needed", "Group B: kitchen digital thermometer needed", "Group C: quality (dryness) projects", "Group D: open systems and the second law"],
    A1: ["Latent heat of vaporization with a kettle", "kettle, digital scale", (N) => `Keep timing after boiling for Δt = 240 + ${N} = ${240 + N} s`],
    A2: ["Charles's law with a trapped air column", "thin tube, liquid drop, water bath", (N, d) => `Initial column length at room temperature = 60 + ${d}×3 = ${60 + 3 * d} mm`],
    A3: ["Boyle's law with a syringe", "syringe, bottle weights", (N) => `First weight = 500 + ${N}×10 = ${500 + 10 * N} g`],
    A4: ["Stairwell barometer", "phone with phyphox", (N, d) => `Floors climbed = 4 + floor(${d}÷3) = ${4 + Math.floor(d / 3)}`],
    A5: ["Homemade U-tube manometer", "tubing, ruler", (N, d) => `Initial liquid column = 15 + ${d} = ${15 + d} cm`],
    A6: ["Weight and density of air", "ball, pump, tire gauge, 0.1 g scale", (N) => `Pump strokes = 20 + ${N} = ${20 + N} (record the pump's specifications)`],
    B1: ["Mixing hot and cold water: entropy generation", "thermometer, digital scale", (N) => `Hot water mass = 200 + ${N} = ${200 + N} g`],
    B2: ["Heat of fusion of ice", "ice, digital scale", (N, d) => `Ice mass ≈ 50 + ${d}×5 = ${50 + 5 * d} g`],
    B3: ["Cooling curve and entropy change", "hot water, timer", (N) => `Water = 200 + ${N} = ${200 + N} g`],
    B4: ["Specific heat of water with a kettle", "kettle, digital scale", (N) => `First batch = 500 + ${N}×5 = ${500 + 5 * N} g; second batch is half of that (not below the minimum fill line)`],
    B5: ["Joule's experiment with a flipping sand tube", "long tube, sand, thermometer", (N) => `Number of flips n = 100 + ${N}×2 = ${100 + 2 * N}; measure and report the tube length`],
    B6: ["Can crush and saturation pressure", "aluminum can, tongs, cold water", (N, d) => `Water in the can = 20 + ${d}×2 = ${20 + 2 * d} mL`],
    B7: ["Lowest temperature of ice and salt", "ice, salt", (N, d) => `First salt amount = 50 + ${d}×10 = ${50 + 10 * d} g`],
    B8: ["Siphon coffee maker: pressure balance with trapped air", "siphon coffee maker, thermometer", (N) => `Initial water in the lower bowl = 300 + ${N}×2 = ${300 + 2 * N} mL`],
    C1: ["Steam quality by condensation calorimetry (advanced)", "silicone tube, thermometer", (N) => `Cold water mass = 300 + ${N} = ${300 + N} g`],
    C2: ["Saturated mixture in a clear lighter", "lighter, ruler", (N, d) => `Observation temperatures: ice bath, room temperature, ${odd(d) ? "hand temperature (odd last digit)" : "warm bath at about 40°C (even last digit)"}`],
    C3: ["Ice fraction of a slushie", "slushie, thermometer", (N) => `Warm water mass = 300 + ${N} = ${300 + N} g`],
    C4: ["Void fraction of boiling water (challenge)", "clear kettle, slow-motion video", (N) => `Water = 500 + ${N}×5 = ${500 + 5 * N} g`],
    D1: ["Steady-flow energy balance of a hair dryer", "hair dryer, garbage bag", () => "Report the bag's rated volume; test both the high and low settings"],
    D2: ["Measured refrigerator COP vs. the Carnot limit", "thermometer, phyphox, water bottles", (N) => `Total bottle mass = 2000 + ${N}×10 = ${2000 + 10 * N} g (power-off warm-up limited to 1 hour)`],
    D3: ["Thermoelectric generator as a heat engine (advanced)", "TEG, multimeter (self-funded)", (N, d) => `Initial hot water temperature = 60 + ${d}×2 = ${60 + 2 * d}°C`],
  },
};

export const CAPACITY = 3;

export function topicList(course) {
  const en = TOPICS_EN[course] ?? { groups: [] };
  return (TOPICS[course] ?? []).flatMap((g, gi) =>
    g.items.map(([id, title, gear, param]) => {
      const [titleEn = title, gearEn = gear, paramEn = param] = en[id] ?? [];
      return { id, title, gear, group: g.group, param, en: { title: titleEn, gear: gearEn, group: en.groups[gi] ?? g.group, param: paramEn } };
    }));
}

export function findTopic(course, id) {
  return topicList(course).find((t) => t.id === id) ?? null;
}

export function paramFor(topic, sid) {
  const N = parseInt(sid.slice(-2), 10);
  const d = parseInt(sid.slice(-1), 10);
  return { N, d, text: topic.param(N, d), textEn: topic.en.param(N, d) };
}
