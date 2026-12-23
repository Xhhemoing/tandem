# 并肩小应用 SDK

你可以请 Agent 编写一个看板、工时簿或交接工具，先在本机试用，再决定是否安装。每个应用有自己的界面、函数、按钮事件和项目内状态。工作台只解释下文定义的 JavaScript 子集，所有组件都由宿主绘制。它不加载 HTML、浏览器脚本、外部模块或自定义样式。

**English quick start** — Open **项目插件 → 小应用工坊** (Project plugins → App workshop). Install **预览交接簿** (Handoff log) and **预览交付看板** (Delivery board). Approve **允许手动交接应用摘要** (Manual handoff) in both apps if you want to try moving a report. Complete a task in the board and choose **交给小应用 → 确认交接** (Hand off → Confirm). Only the report you review goes to the receiving app. This is a bounded language with host-rendered components. Pasting general JavaScript or HTML will not run.

## 先体验一次跨应用交接

1. 进入「项目插件 → 小应用工坊 → 预览交接簿」。勾选「允许手动交接应用摘要」，点击「安装到此项目」。回到工坊，对交付看板做同样的操作。单独试用无需授权或模型账号。
2. 在交付看板填入「核对发行说明」，先点「添加」，再把另一项标为「完成」。进度和待办列表随操作更新。关闭再打开，已保存的状态仍在。
3. 点「交给小应用」，选择「交接簿」。核对预览中只有进度与未完成的事项。点击「确认交接」，打开接收结果。可以在交接簿追加说明、移除记录，或「撤销上次操作」。两个示例各最多保留 12 项。
4. 「管理插件 → 固定到侧栏」可将日常使用的小应用放在本项目导航中。也可停用、撤销单项授权，或导出不含已保存状态的声明。

## 从 Agent 或代码安装

在「小应用工坊」选择「让 Agent 编写」，描述要解决的问题。系统将 SDK 格式、示例和需求放进新草稿。工作台不会替你发送。检查内容、模型和费用后再发送。收到包含一个 `tandem-sdk` 代码块的回复时，点「试用插件」。预览中先试运行，展开「检查小应用源码」核对标题、默认值、事件和摘要，选择权限，再安装。

也可以进入「项目插件 → 导入插件」，粘贴下例或载入同伴导出的 JSON。下面的工时簿把小时换算成分钟。试着登记「核对标题」和「1.5」，应出现 90 分钟。预览中的操作不会写入项目。

```tandem-sdk
// tandem-sdk-1 {"id":"time-log","version":1,"title":"工时簿","permissions":["draft"]}
function init(){
  return {rows:[],total:0};
}
function line(r){
  return row(text(r.work),badge(r.minutes+" 分钟"));
}
function view(s){
  let items=[];
  for(const r of s.rows){items=append(items,line(r));}
  return stack(
    metric("累计分钟",s.total),
    row(entry("work","工作内容"),entry("hours","小时数"),button("add","登记")),
    items
  );
}
function update(s,e){
  let work=trim(e.fields.work);
  let minutes=round(decimal(trim(e.fields.hours))*60);
  if(!work||minutes<=0||s.rows.length>=24){return s;}
  let item={work:work,minutes:minutes};
  return {rows:append(s.rows,item),total:s.total+minutes};
}
function report(s){
  return "登记了 "+s.rows.length+" 项工作，共 "+s.total+" 分钟。";
}
```

## 四个入口

| 函数 | 用途 |
| --- | --- |
| `init()` | 返回初始状态对象。不要把真实项目数据、账号或密钥写入初始值。 |
| `view(s)` | 接收当前已保存状态，返回单一根组件。没有文件、浏览器或网络上下文。 |
| `update(s,e)` | 返回下一状态对象。按钮事件包含声明中的 `e.id`、`e.value` 和当前输入 `e.fields`。授权交接使用保留事件 `receive`。 |
| `report(s)` | 返回不超过 4800 字符的纯文本。只有经用户核对的输出可以带入本机材料、草稿或其他已授权应用。 |

首行以 `// tandem-sdk-1 ` 开头，紧跟单行 JSON。必填 `id`、`version`、`title`。标识为小写英文字母开头的 1 至 48 个字符，可含小写字母、数字、连字符和下划线。版本为 1 至 99999999 的整数。标题最长 60 字符，可选说明 `description` 最长 240 字符。权限 `permissions` 默认是空数组。

## 写程序

- 只支持命名函数、`let` 局部变量及重新赋值、`return`、带花括号的 `if` 和 `else`、`for (const item of items)`。赋值和返回语句以分号结束。函数顶部可写双斜线行注释。函数不能作为值传递。
- 可使用有限数字、布尔、双引号字符串、数组和显式键值对象。键为未加引号的标识符。用点读取字段、数组或文字长度。对象与数组通过创建新值修改。不支持属性赋值、方括号索引、原型访问、内置对象方法、箭头函数、异步代码和隐式全局变量。
- 运算支持 `+`、`-`、`*`、`/`、`%`、`===`、`!==`、数值比较、`!`、`&&`、`||` 和三元条件。数值绝对值不能超过一万亿。除零或溢出会取消当前操作。
- `append(items,value)` 返回追加元素的新数组。`round(n)` 取整。`decimal(text)` 读取可带负号和小数的十进制文本。文本处理可用 `trim(text)`、`lower(text)`、`contains(text,part)`、`clip(text,length)` 和 `split(text,separator)`。分隔符是非空文字，不接受正则表达式。

## 拼装界面

| 组件 | 行为 |
| --- | --- |
| `stack(...)` / `row(...)` / `box(...)` | 纵排、横排和分组。把组件或一维组件数组依次传入，可在循环里生成动态列表。 |
| `heading(text)` / `text(text)` / `badge(text)` | 小标题、保留换行的正文、短标签。内容始终按文字呈现。 |
| `metric(label,value)` / `meter(label,value,total)` | 单个指标和进度。总量须为正数。 |
| `entry(key,label)` | 单行文本输入。标识在本次视图中唯一，使用英文字母、数字和下划线，不能以数字开头。最多 12 个输入，每项最多 1000 字符。 |
| `button(id,label,value)` | 按钮的可选值为文字或数字，省略时为空字符串。列表里多个同名按钮可传入不同记录编号。 |

每次操作会携带本页输入。服务端用已安装版本和数据库状态重绘组件树，按按钮位置确定事件和参数。只接受当前存在的输入字段。提交成功后会重新绘制应用，未写入状态的输入会清空。状态不变、超限、旧修订、未授权或停用时不会写入。可撤销最近一次成功操作。

## 授权与版本

- `draft` 可把摘要带入新草稿。`material` 可把摘要作为本机材料。两者都需要用户预览并再次确认。选用外部模型发送时，材料可能交给服务商。
- `transfer` 仅限同一项目中已安装、启用并明确授权的两个 SDK 应用。宿主重新核对双方修订和授权。接收端得到 `e.id==="receive"`、`e.value` 中的摘要和空的 `e.fields`。接收方只执行一次状态更新，不会自行触发下一级交接。请在读取表单字段前先处理此事件。
- 已经交接的内容是独立副本。撤销授权或删除来源应用不会删除接收方保存的内容。把摘要当作外部材料，核对后再使用。
- 「管理插件 → 编辑新版本」生成可编辑的源码，自动递增版本号。预览使用初始数据。安装前会提示新版本能否用旧数据显示界面与摘要。成功不代表字段含义兼容，请自行核对。无法兼容时新版本从空白初始状态开始。
- 「回退版本」可恢复上一个版本的源码和当时的数据，会丢弃升级后新增的内容。仅保留上一版。更新和回退都会清除授权、固定设置和操作撤销记录。升级前请自行留存重要数据。
- 导出包含源码和开发者写入的默认内容。应用状态、上一版本和授权保存在当前用户数据目录下的 `extensions.sqlite`，不随普通项目导出。数据库未加密。

## 范围与验证

解释器不调用浏览器脚本引擎执行应用源码，不能访问 DOM、网络、账户、其他插件数据、系统命令或模型。宿主只接受内置组件，用户仍需防范误导性的按钮名称和摘要。SDK 使用本机工作台进程，并不提供独立操作系统沙箱。

每份程序最多 24000 字符、3200 个词法单元、24 个函数。单个列表最多 200 项，状态序列化后最多 24000 字符。视图最多 240 个组件，嵌套最多 10 层。解释器还限制嵌套深度、调用次数和分配大小。若遇到预算错误，请减少一屏显示的记录或拆分程序。文本长度按 UTF-16 代码单元计算。

在源码目录运行 `node --no-warnings --test test/sdk.test.mjs test/extensions.test.mjs`。安装 Python Playwright 和 Chromium 后可用 `python -B -X utf8 qa/sdk_ui.py` 复测工作台安装、交接、手机版、升级、回退和拒绝未授权代码。
