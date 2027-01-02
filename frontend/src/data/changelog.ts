/**
 * Aspiro changelog — the human-maintained "What's New" history shown to users.
 *
 * HOW TO ADD A RELEASE: prepend a new entry to the TOP of CHANGELOG (newest
 * first) and the `version` of that entry automatically becomes CURRENT_VERSION.
 * Users who haven't seen it yet get the "What's New" modal on their next visit.
 * Keep highlights user-facing and benefit-led — say what improved for them, not
 * the internal change. Every string is bilingual (zh-TW primary, en fallback).
 * Then run `node scripts/capture-readme-screenshots.mjs` to record the release's
 * screenshots under docs/images/screenshots/<version>/.
 */

export interface ChangelogHighlight {
    emoji: string;
    text: { zh: string; en: string };
}

export interface ChangelogEntry {
    /** Machine version key, also the "seen" marker. Date-based, e.g. "2026.07". */
    version: string;
    /** Release date (ISO), shown to the user. */
    date: string;
    title: { zh: string; en: string };
    highlights: ChangelogHighlight[];
}

export const CHANGELOG: ChangelogEntry[] = [
    {
        version: '2027.01',
        date: '2027-01-01',
        title: { zh: '年度回顧', en: 'Year in Review' },
        highlights: [
            {
                emoji: '🗓️',
                text: {
                    zh: '「本月回顧」改名為「財務回顧」，上方可以切到「年」：全年收入、支出和存下的錢怎麼累積、12 個月 × 各大分類、大筆支出，以及資產從年初到年底的變化。電腦版的表格也列出每月買進多少投資，點月份就能看當月回顧。',
                    en: 'Month in Review is now Review, with a Year view: how earnings, spending and savings added up, every month by group, your largest expenses, and your balances from January to December. On a computer the table also shows what you invested each month, and a month opens its own review.',
                },
            },
            {
                emoji: '🎁',
                text: {
                    zh: '家人資助、紅包和退款會和「自己賺的」分開算。月回顧、總覽的儲蓄率、目標速度和預算的平常收入也改成這樣，看得出靠自己存了多少。',
                    en: 'Family help, gifts and refunds are kept apart from what you earned. The month view, the dashboard savings rate, goal pace and your usual income in Budget now work this way too, so you can see what you saved yourself.',
                },
            },
            {
                emoji: '🏦',
                text: {
                    zh: '還掉的貸款本金現在算「存下」，只有利息算支出：現金變少，負債也一樣變少。財務回顧、總覽的儲蓄率和 LINE 的 /balance 都改成這樣，也會列出還了多少本金。',
                    en: 'Loan principal you repay now counts as saved, and only the interest as spent: the cash goes, and so does as much debt. The reviews, the dashboard savings rate and /balance in LINE all work this way, and the reviews show how much you repaid.',
                },
            },
            {
                emoji: '💰',
                text: {
                    zh: '「預算規劃」會提醒你每月收入是否填得比最近實際入帳高；每月預算也可以設為「從存款支出」，例如用預留的錢付貸款，就不會佔用本月還能花的錢。',
                    en: 'Budget tells you when the income you set is above what has been coming in, and a monthly limit can be paid from savings, such as loan payments from money kept for them, so it leaves this month alone.',
                },
            },
            {
                emoji: '🧮',
                text: {
                    zh: '估算更接近實際：「緊急儲備」改為「現金可撐」，把生活錢包和緊急錢包中沒有指定給目標的錢，除以最近三個完整月份的平均支出，成長預測改用 7% 報酬並顯示真正的負債，目標時間和「理財目標」頁一致，「理財旅程」改用你平常每月的投入推估。',
                    en: 'Estimates closer to reality: the emergency runway is now "Cash lasts": cash in Life and Emergency that no goal holds, over your last three full months of spending, the growth forecast assumes 7% and shows what you owe, goal dates match the Goals page, and the portfolio journey uses what you usually invest a month.',
                },
            },
            {
                emoji: '📈',
                text: {
                    zh: '「資產走勢」和 SPY、0050 比較時，新投入的錢不再算成報酬；年初和過去的區間也都能比較。',
                    en: 'Compared with SPY or 0050, the portfolio trend no longer counts money you added as return, and it works for past and very short periods.',
                },
            },
            {
                emoji: '⚖️',
                text: {
                    zh: '「生命週期投資」會列出每筆貸款買了什麼、漲跌多少、付了多少利息，直接看到借錢投資到目前的實際賺賠（進階）。',
                    en: 'Lifecycle investing now lists what each loan bought, how it has moved and the interest paid, so you see what borrowing has really made so far (premium).',
                },
            },
            {
                emoji: '💸',
                text: {
                    zh: '貸款頁新增「一次還款試算」：選日期和金額，就能看到省多少利息、月付變成多少、還剩多少現金（進階）。',
                    en: 'Loans can now work out one large payment: pick a day and an amount to see the interest saved, the new monthly payment and the cash left (premium).',
                },
            },
            {
                emoji: '🏠',
                text: {
                    zh: '「買房規劃」不再把現在的房租疊在房貸上，可負擔的總價會更接近實際（進階）。',
                    en: 'Home planning no longer adds today’s rent on top of a mortgage, so the price you can afford is closer to the truth (premium).',
                },
            },
            {
                emoji: '🔎',
                text: {
                    zh: '早期沒有連結持股的買股紀錄，不再算成生活支出。部分月份的支出會變少，存下的錢會變多。',
                    en: 'Older stock purchases without a linked holding no longer count as spending, so some past months now show less spent and more saved.',
                },
            },
        ],
    },
    {
        version: '2026.12',
        date: '2026-12-30',
        title: { zh: '先看見下個月', en: 'See next month coming' },
        highlights: [
            {
                emoji: '🧮',
                text: {
                    zh: '全新「預算規劃」：依大分類設定每月和年度預算，看到本月還能花多少，以及照計畫一年後剩多少現金。',
                    en: 'New Budget page: set monthly and yearly limits by group, see what is left this month, and how much cash the plan leaves in a year.',
                },
            },
            {
                emoji: '🏦',
                text: {
                    zh: '定存可以記到期日和它屬於哪個目標，到期前會提醒，也能直接續存或取回。',
                    en: 'Fixed deposits keep their maturity day and the goal they belong to, remind you before they mature, and can be renewed or returned.',
                },
            },
            {
                emoji: '✅',
                text: {
                    zh: '「現金對帳」（在交易記錄裡）比對銀行餘額和帳上現金，幫你找出漏記或重複的紀錄。',
                    en: 'Check your cash, from Transactions, compares bank balances with your books to find missing or repeated entries.',
                },
            },
            {
                emoji: '🏡',
                text: {
                    zh: '「買房規劃」加入房價所得比、房貸負擔率，和用實價登錄做的房價地圖（進階）。',
                    en: 'Home planning adds price-to-income, mortgage burden, and a price map built on actual sale records (premium).',
                },
            },
            {
                emoji: '📱',
                text: {
                    zh: '手機版重新設計：首頁直接告訴你今天還能花多少、有什麼待處理。',
                    en: 'The phone app is redesigned: home tells you what you can spend today and what is waiting for you.',
                },
            },
            {
                emoji: '⏱️',
                text: {
                    zh: '台股收盤價改用證交所和櫃買中心的官方價格，交易時間每 15 分鐘更新一次。',
                    en: 'Taiwan closing prices now come from the exchanges themselves, and prices refresh every 15 minutes in trading hours.',
                },
            },
        ],
    },
    {
        version: '2026.11.2',
        date: '2026-11-30',
        title: { zh: '每筆錢都有用途', en: 'Every dollar has a job' },
        highlights: [
            {
                emoji: '🎯',
                text: {
                    zh: '可以為目標預留生活錢包裡的錢，「可用」會扣掉它。之後從目標付款或投資，進度都會跟著算。',
                    en: 'Set aside Life Wallet cash for a goal and Available leaves it out. Pay or invest from the goal later and its progress follows.',
                },
            },
            {
                emoji: '🔁',
                text: {
                    zh: '共同支出可以設定每週、每月或每年自動分攤，修改要對方同意，也能提醒對方結清（進階）。',
                    en: 'Shared bills can repeat weekly, monthly or yearly, change only with your partner’s approval, and remind them to settle up (premium).',
                },
            },
            {
                emoji: '🏷️',
                text: {
                    zh: '記帳先選六個大分類，想細分再選細項；也能設定帳單提醒，並標記代墊的錢。',
                    en: 'Pick one of six groups first and a finer detail only if you want it. Bill reminders and money you paid for others are supported too.',
                },
            },
            {
                emoji: '🌡️',
                text: {
                    zh: '儀表板新增台股估值（席勒本益比），看現在相對過去是貴還是便宜。',
                    en: 'The dashboard shows how expensive Taiwan stocks are against their own history (Shiller P/E).',
                },
            },
            {
                emoji: '❔',
                text: {
                    zh: '主要頁面右上角的「？」會帶你認識每個區塊。',
                    en: 'The ? at the top of the main pages walks you through each section.',
                },
            },
        ],
    },
    {
        version: '2026.11',
        date: '2026-11-07',
        title: { zh: '和伴侶分帳', en: 'Split bills with your partner' },
        highlights: [
            {
                emoji: '🧾',
                text: {
                    zh: '「儲蓄」新增「共同支出」分頁。分攤一筆帳單（平分、比例或指定金額）後，你們的帳戶各自只記錄自己那一份，總額剛好等於實際付出的錢。對方接受前，不會有任何東西寫進他的帳戶。',
                    en: 'Savings has a Shared spending tab. Split a bill (50/50, by percent or a set amount) and each of your accounts records only your own share, so the two add up to exactly what was paid. Nothing reaches your partner’s account until they accept.',
                },
            },
            {
                emoji: '🤝',
                text: {
                    zh: '結清欠款：記錄對方已還你錢會立即生效；你還給對方的錢，需等對方確認收到。兩邊帳戶都不會多一筆紀錄，因為各自原本就只記了自己的份額。',
                    en: 'Settle up: record that your partner paid you back and it counts at once; money you paid them counts once they confirm it arrived. Neither account gains an entry, since each already holds only its own share.',
                },
            },
            {
                emoji: '✂️',
                text: {
                    zh: '已記錄的支出也能分攤：在「交易」裡點該筆的 ⋮ 選「與夥伴分攤」。對方接受後，它會變成你的份額；撤回或被拒絕則原封不動還給你。',
                    en: 'Split an expense you already recorded: on Transactions, open its ⋮ menu and choose Split with partner. Once they accept it holds only your share; withdraw it or have it declined and it’s yours again, unchanged.',
                },
            },
        ],
    },
    {
        version: '2026.09.3',
        date: '2026-09-24',
        title: { zh: '還債獨立成一欄', en: 'Debt repayments get their own column' },
        highlights: [
            {
                emoji: '🏦',
                text: {
                    zh: '「月度總結」新增「還債」欄。貸款還款原本被算進「其他」，讓那一欄看起來像是花掉的錢——其實大部分是在還信貸。你自己歸在「居住」的房貸仍留在該處；從「貸款」頁記錄的還款算在「還債」（原本在「其他」），「居住」欄數字不變。',
                    en: 'Monthly Summary has a Debt column. Loan repayments used to be summed into Others, so that column read as money spent when most of it was servicing a loan. A mortgage you file under Housing stays there; payments recorded from the Loans page count as Debt (they were in Others before), so the Housing column is unchanged either way.',
                },
            },
        ],
    },
    {
        version: '2026.09.2',
        date: '2026-09-17',
        title: { zh: '更精簡的頁面', en: 'Fewer, clearer pages' },
        highlights: [
            {
                emoji: '📅',
                text: {
                    zh: '「報告分析」併入「本月回顧」：每個月的收支、分類與錢包變動都在這裡，一整年的月度數字在「月度總結」，CSV 匯出在交易記錄與投資組合頁。舊連結會自動帶你過去。',
                    en: 'Reports is now Month in Review: each month\'s income, spending, categories and wallet moves are there, a year of months is in Monthly Summary, and CSV export is on Transactions and Portfolio. Old links take you there.',
                },
            },
            {
                emoji: '🧹',
                text: {
                    zh: '移除「AI 理財顧問」：它只能用固定範本回覆，並不是真正的 AI。同樣的數字都在儀表板與本月回顧。',
                    en: 'AI Chat is gone: it answered from fixed templates rather than a real AI. The same numbers are on the dashboard and in Month in Review.',
                },
            },
            {
                emoji: '📐',
                text: {
                    zh: '每個頁面頂端的按鈕，現在大小與樣式一致。',
                    en: 'The buttons at the top of every page now share one size and style.',
                },
            },
        ],
    },
    {
        version: '2026.09',
        date: '2026-09-15',
        title: { zh: '本月回顧，與算得對的每一筆錢', en: 'Month in Review, and money that adds up' },
        highlights: [
            {
                emoji: '📖',
                text: {
                    zh: '全新「本月回顧」：一次看懂這個月——錢花到哪裡、從哪裡來、三個錢包各變動多少，以及目標進度。',
                    en: 'New Month in Review: where your money went and came from, how each of your three wallets moved, and your goals, all in one read.',
                },
            },
            {
                emoji: '⚖️',
                text: {
                    zh: '比較說得清楚：每個變化都註明是與哪個月份的整月相比。',
                    en: 'Clearer comparisons: every change says which month it is measured against, the whole of it.',
                },
            },
            {
                emoji: '💱',
                text: {
                    zh: '金額全面以台幣計算：外幣交易依即時匯率換算，已取消或刪除的交易不再計入，儀表板、報表、LINE 與 AI 助理的數字一致。',
                    en: 'One currency everywhere: foreign transactions convert to TWD at live rates, and cancelled or deleted ones no longer count, so the dashboard, reports, LINE and the AI assistant agree.',
                },
            },
            {
                emoji: '🎯',
                text: {
                    zh: '退休目標即使改過名稱，也會以投資組合計算進度；若有多個退休目標，投資組合只計入一次。',
                    en: 'Your retirement goal tracks your portfolio even after a rename, and with more than one, the portfolio is counted once.',
                },
            },
            {
                emoji: '🧭',
                text: {
                    zh: '每個頁面都能從側邊欄找到；夥伴比較移到「儲蓄」頁，淨資產也扣除了負債。',
                    en: 'Every page is reachable from the sidebar; peer comparison now lives in Savings, with net worth that subtracts debt.',
                },
            },
            {
                emoji: '🛡️',
                text: {
                    zh: '匯率服務暫時無法連線時，改用最近一次的真實匯率，而不是過時的估計值。',
                    en: 'When the exchange-rate service is down, the last real rate is used instead of an outdated estimate.',
                },
            },
        ],
    },
    {
        version: '2026.07',
        date: '2026-07-19',
        title: { zh: '購屋規劃與更聰明的儀表板', en: 'House planning & a smarter dashboard' },
        highlights: [
            {
                emoji: '🏡',
                text: {
                    zh: '全新「買房規劃」頁：買 vs 租模擬、購屋準備度評分，以及買房心法。',
                    en: 'New House Plan page: buy-vs-rent simulator, a buy-readiness score, and guiding principles.',
                },
            },
            {
                emoji: '🚗',
                text: {
                    zh: '「先買車會怎樣？」：試算買車與車貸會讓購屋時程延後多久。',
                    en: '"Buy a car first?" — see how a car and its loan delay your house timeline.',
                },
            },
            {
                emoji: '📊',
                text: {
                    zh: '儀表板熱力圖：投資組合與現金流分類，可懸停下鑽細節。',
                    en: 'Dashboard heatmaps for holdings and spending, with hover drill-down.',
                },
            },
            {
                emoji: '💱',
                text: {
                    zh: '可在設定中變更偏好貨幣；轉帳現在能真正雙邊編輯。',
                    en: 'Change your preferred currency in Settings; transfers are now fully editable.',
                },
            },
            {
                emoji: '🧪',
                text: {
                    zh: '示範模式覆蓋更完整，登入前就能體驗更多功能。',
                    en: 'Broader demo-mode coverage — explore more before you sign in.',
                },
            },
        ],
    },
    {
        version: '2026.06',
        date: '2026-06-30',
        title: { zh: '介面煥然一新與成長預測', en: 'A fresh look & growth forecasting' },
        highlights: [
            {
                emoji: '✨',
                text: {
                    zh: '全站介面與體驗優化：更清楚的卡片、深色模式與無障礙改進。',
                    en: 'App-wide UI/UX polish: clearer cards, dark mode, and accessibility.',
                },
            },
            {
                emoji: '📈',
                text: {
                    zh: '成長預測：依你的儲蓄與報酬率，估算資產何時達成各項目標。',
                    en: 'Growth Forecast: project when your assets reach each goal from your saving & returns.',
                },
            },
        ],
    },
];

/** The latest release — used as the per-user "last seen" marker. */
export const CURRENT_VERSION = CHANGELOG[0].version;
