"use client";

import "./office-home.css";
import { useState } from "react";
import {
  ArrowLeftRight, BarChart3, BookOpen, CalendarDays, ChartNoAxesColumn,
  ClipboardList, CodeXml, GraduationCap, Laptop, Map, MessagesSquare, Mic,
  PenLine, Presentation, Sheet, SlidersHorizontal, Timer, WandSparkles, X,
  type LucideIcon,
} from "lucide-react";

type Task = readonly [label: string, prompt: string, icon: LucideIcon];
type Batch = readonly [Task, Task, Task];

// Keep each batch varied. Every prompt can be sent as written, including the
// interview prompts, which start by asking one concrete question.
export const taskBatches: readonly Batch[] = [
  [
    ["把一句模糊的想法，变成好用的提示词",
      "我只想到了「帮我做个学习计划」。请先问我最关键的一个问题，等我回答后再继续，最多问 3 个。然后把我的想法改写成一段能直接复制的提示词，解释你补了哪些关键信息。最后用这段提示词示范第一天的安排。", WandSparkles],
    ["做一张改完房租就能算出每月结余的 Excel 表",
      "帮我做一份可编辑的 Excel 月度预算表。先按到手工资 8500 元、房租 2600 元、吃饭 1800 元、交通 300 元、其他支出 900 元试算。用公式算出结余和储蓄率，把能修改的数字标成浅蓝色。再告诉我，如果每月想存 3000 元，房租最多能接受多少。", Sheet],
    ["做一个能拖动滑块、看懂日食原理的网页",
      "给小学五年级的孩子做一个能离线打开的单页 HTML。用俯视图画出太阳、月球和地球，让孩子拖动滑块移动月球，观察影子什么时候落到地球上。标明这是示意图，解释为什么每个月都有新月却不一定有日食。最后出一道能在网页里验证答案的小题。", SlidersHorizontal],
  ],
  [
    ["用 6 页 PPT 给同事讲清楚 AI 为什么会答错",
      "我要在部门午会上讲 5 分钟，听众没有技术背景。请直接做一份 6 页可编辑的 PPT，用一个虚构的报销规定贯穿全篇，对比 AI 看似靠谱的错误回答和查证后的回答。每页只讲一个观点，配一句讲稿，最后给出同事今天就能用的核对清单。", Presentation],
    ["第一次去成都，安排一个不用早起的周末",
      "两个人第一次去成都，住春熙路，周六上午 10 点出发，周日下午 5 点前到成都东站。喜欢小吃、茶馆和老街，每天最多走 8 公里。按顺路程度排两天行程，列出每段交通、预计用时和人均花费，给一个下雨时的替代方案。把需要出发前核实的地方单独标出来。", Map],
    ["模拟一场产品经理面试，追问我的回答",
      "你来面试我，应聘岗位是初级产品经理。第一题从「外卖订单突然下降，你会怎么查」开始。一次只问一题，等我回答后针对最薄弱的一点追问。三轮后，引用我的原话给反馈，示范怎样把其中一个回答讲得更有说服力。", Mic],
  ],
  [
    ["算算一家小咖啡店每天卖多少杯才能回本",
      "我在考虑开一家外带咖啡店。每月租金 8000 元、人工 12000 元、其他固定成本 2500 元，每杯卖 18 元，原料和包装共 6 元，每月营业 26 天。算出每天至少卖多少杯才能保本，画出日销 40 到 140 杯的月利润曲线。再算降价 2 元后每天要多卖几杯。列出还没算进去的成本。", ChartNoAxesColumn],
    ["把一句催进度的话，改得礼貌又有用",
      "原话是「这个到底什么时候能给我？大家都等着呢」。我需要合作方周四下午 3 点前确认设计稿，否则周五无法上线。帮我写三版微信消息，分别适合第一次提醒、已经逾期和需要对方给备选时间的情况。每版不超过 80 字，说明哪句话能让对方更容易回复。", PenLine],
    ["做一个手机上能用的番茄钟，带专注记录",
      "请做一个单文件 HTML 番茄钟，手机和电脑都能直接打开。默认专注 25 分钟、休息 5 分钟，支持自定义、暂停和重置。刷新页面后倒计时要准确，今天完成的次数保存在本机。界面只保留大数字和必要按钮，做完告诉我怎么用 10 秒验证计时功能。", Timer],
  ],
  [
    ["用一次抽奖讲懂条件概率，再考考我",
      "我总是分不清「抽中红球的概率」和「已知抽中了红球，它来自哪个袋子」。请用两个袋子、每袋 10 个球设计一个例子，先画一张分支图，让我猜答案。等我回答后再用实际球数解释，最后换一组数字让我检验自己是否真的懂了。", GraduationCap],
    ["新功能要不要上线？帮我找出方案里的漏洞",
      "我们做的是读书打卡应用，想用连续签到排行榜提高留存。你扮演持反对意见的产品负责人，先列出 3 个最可能适得其反的场景，再设计一个两周内能做完的小实验。明确主要指标、需要警惕的副作用，以及什么结果会让你建议停止上线。", MessagesSquare],
    ["做一张能自动提醒到期的订阅管理表",
      "请生成一份 Excel 订阅管理表，放入视频会员、云盘、音乐和办公软件四条虚构示例，覆盖月付和年付。自动折算每月成本，用公式标出未来 7 天即将续费的项目，取消后不再计入总额。加一张按类别统计全年支出的图，留出我自己添加订阅的位置。", ClipboardList],
  ],
  [
    ["买电脑选大内存还是大硬盘？按我的用途分析",
      "我在两台同价、同处理器的电脑之间犹豫，一台是 32 GB 内存加 512 GB 硬盘，另一台是 16 GB 内存加 1 TB 硬盘。先问我平时最常同时打开哪些软件，等我回答后再给建议。用我实际会遇到的场景解释差别，也说清什么情况下应该反过来选。", Laptop],
    ["从零学 SQL，用一家奶茶店的订单练手",
      "我没学过 SQL。请虚构一家奶茶店的 12 笔订单，包含日期、饮品、单价、数量和退款状态。先展示数据，示范怎样查出卖得最多的饮品，解释每行 SQL 的作用。再让我试着算扣除退款后的营业额，等我提交答案后指出错误。", CodeXml],
    ["给 12 个人安排一场 45 分钟的项目复盘会",
      "项目延期了两周，我要主持一场 12 人参加的复盘会，有研发、设计和运营。请排一份总计 45 分钟的议程，确保每个人都有机会发言。写出开场白、把互相指责拉回事实的两句主持词，以及最后能现场填写的行动表。", CalendarDays],
  ],
  [
    ["用一组销售数据找出订单变少的原因",
      "一家网店上周有 10000 次访问、800 次加购、400 笔付款，本周有 12000 次访问、840 次加购、336 笔付款。请画一张两周对比的漏斗图，算出每一步的转化率。指出哪一步损失最大，区分数据能证明的事实和需要验证的猜测，再列出最值得补查的两项数据。", BarChart3],
    ["把一个故事创意写成有反转的短篇小说",
      "故事从「我每天都会收到一张明天的天气预报，今天收到的却是寻人启事」开始。请先构思三个走向完全不同的结局，选一个最能呼应开头的，写成 800 字左右的悬疑短篇。用第一人称，埋下两处读完才看得懂的线索。把线索解析放到正文之后。", BookOpen],
    ["比较两份工作，算上通勤后哪份更划算",
      "工作 A 月到手 12000 元，单程通勤 60 分钟；工作 B 月到手 10500 元，单程通勤 15 分钟。两份工作都是每天 8 小时、每月到岗 22 天。把通勤算进时间成本，比较两份工作的实际时薪和一年可支配时间的差距。再算 A 每周居家几天，时薪才能追上 B。", ArrowLeftRight],
  ],
];

export function OfficeSuggestions({ mobile, onPick }: { mobile: boolean; onPick: (prompt: string) => void }) {
  const [batch, setBatch] = useState(0);
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  return <section className="office-suggestions" aria-label="试试这些任务" style={{ marginInline: mobile ? 16 : 48 }}>
    <div>
      <header>
        <span>试试这些任务</span>
        <button type="button" onClick={() => setBatch(current => (current + 1) % taskBatches.length)}>换一批</button>
        <button type="button" aria-label="关闭任务推荐" onClick={() => setHidden(true)}><X size={16} strokeWidth={1.5} aria-hidden="true" /></button>
      </header>
      {taskBatches[batch].map(([label, prompt, Icon]) => (
        <button key={label} type="button" onClick={() => onPick(prompt)}>
          <span className="office-suggestion-icon"><Icon size={18} strokeWidth={1.65} aria-hidden="true" /></span>
          <span className="office-suggestion-label">{label}</span>
        </button>
      ))}
    </div>
  </section>;
}
