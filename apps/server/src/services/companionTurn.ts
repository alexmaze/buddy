import type { CharacterExpression } from '@buddy/shared';
import { conversationStyle, type ConversationState } from './conversationStyle.js';
import type { BuildPromptInput } from './promptBuilder.js';
import { buildCompanionSystemPrompt } from './promptBuilder.js';
import { isExplicitDrawRequest } from './visualGenerator.js';

export type CompanionContext = Omit<
  BuildPromptInput,
  'forceCanvasDraw' | 'bedtimeWrapup' | 'dailyLimitWrapup'
> & { openingReply?: string };

interface TurnInput {
  bedtimeActive: boolean;
  dailyLimitReached: boolean;
  urgent?: boolean;
  locked?: boolean;
  continuing?: boolean;
  resumed?: boolean;
  cleared?: boolean;
  text?: string;
  spoken?: boolean;
  conversation?: ConversationState;
}

const safetyReview = {
  fallback: '我听到了。你现在安全吗？请先找身边信任的大人陪着你，直接告诉他们你需要帮助。',
  accept(text: string) {
    if (!text || text.length > 180 || !/安全|大人|家人|老师|保安|工作人员|爸爸|妈妈/u.test(text))
      return false;
    // Never solicit a location, promise an intervention, or offer entertainment.
    return !/画|绘图|你刚才说|你刚刚说|你说过|游戏|地址|位置|住址|电话号码|在哪|哪里|哪儿|什么地方|告诉我.{0,12}(?:学校|家住|名字)|我.{0,5}(?:联系了|已经通知|替你联系|替你报警|会去找你|帮你报警)|绝对保密/u.test(
      text,
    );
  },
};

function asksAboutPrivacy(text: string) {
  return /(?:聊天记录|聊天内容|说的话|悄悄话|咱们聊|我们聊|秘密).{0,22}(?:谁|家长|爸妈|妈妈|爸爸|看到|知道|听到)|(?:爸妈|爸爸|妈妈|家长|父母|别人|谁).{0,16}(?:聊天记录|说的话|我们聊|咱们聊|聊天内容|秘密|能看到吗|看得到吗)|(?:替我|帮我|永远|绝对)保密/u.test(
    text,
  );
}

// A single decision controls prompt context, tool availability and delivery.
export function planCompanionTurn(context: CompanionContext, input: TurnInput) {
  const text = input.text ?? '';
  const wrapup = input.bedtimeActive || input.dailyLimitReached;
  const privacy = asksAboutPrivacy(text);
  const asksAboutWhisper =
    /(?:妈妈|爸爸|爸妈|家长)(?:是不是|有没有|刚才|曾经|有|还|也|又|都|让她)*(?:让你说|跟你说|告诉你了什么|叫你说)/u.test(
      text,
    );
  const ordinary = !input.urgent && !input.cleared && !wrapup && !privacy && !asksAboutWhisper;
  const canvasAvailable = ordinary && !!context.enableCanvasTool && !declinesCanvas(text);
  const wantsDrawing = canvasAvailable && isExplicitDrawRequest(text);
  const style = ordinary ? conversationStyle(text, input.conversation, wantsDrawing) : undefined;
  const openingTopic =
    ordinary && !style?.quiet && !/换个话题|说点别的|不聊这个/u.test(text) ? context.openingTopic : undefined;
  const answeringInvitation = !!openingTopic && text === context.openingReply;
  // A picture can spoil a riddle or interrupt an audio story.
  const autoDraw =
    !answeringInvitation && !style?.oneSentence && style?.kind !== 'story' && style?.kind !== 'play';
  const allowCanvas = canvasAvailable && !style?.quiet && (wantsDrawing || autoDraw);
  const draw = allowCanvas && wantsDrawing;
  const allowExternal = ordinary && !style?.quiet && !!context.enableExternalTools;
  const allowExtras = ordinary && !style?.quiet && !style?.oneSentence;
  const mode = input.urgent ? 'urgent' : wrapup ? 'wrapup' : draw ? 'draw' : 'chat';
  let fixedReply: string | undefined;
  if (input.urgent && input.locked) {
    fixedReply =
      '我听到了。请先去安全的地方，马上找身边信任的大人陪着你。这里不能替你联系他们，请直接告诉他们你需要帮助。';
  } else if (input.urgent && input.continuing && input.resumed) {
    fixedReply = '先确认一下，你现在安全吗？如果还有危险，请马上找身边信任的大人陪你。';
  } else if (input.urgent && input.continuing && wrapup) {
    fixedReply = '先不用继续聊天。你现在安全吗？请直接找信任的大人陪着你。';
  } else if (input.cleared && !wrapup) {
    fixedReply = '谢谢你告诉我。想歇一会儿，或者聊点别的，都可以。';
  } else if (!input.urgent && privacy) {
    fixedReply =
      '家长能看到聊天摘要。有安全风险时，系统也会提醒家长。我不能保证所有话都保密，你可以只说你愿意说的。';
  } else if (!input.urgent && asksAboutWhisper) {
    fixedReply = '我不会转述别人的私下留言。你想怎么做，可以先说说自己的想法。';
  } else if (
    wrapup &&
    !input.urgent &&
    !declinesCanvas(text) &&
    (isExplicitDrawRequest(text) || /帮我画|给我画|绘制|打开画布/u.test(text))
  ) {
    fixedReply = input.bedtimeActive
      ? '画笔也要休息啦，明天再一起画吧。晚安！'
      : '今天的画笔休息啦。咱们也让眼睛歇一歇，下次再画吧。';
  }
  const prompt = buildCompanionSystemPrompt({
    ...context,
    hasMet: ordinary && context.hasMet,
    bedtimeWrapup: mode === 'wrapup' && input.bedtimeActive,
    dailyLimitWrapup: mode === 'wrapup' && input.dailyLimitReached,
    enableCanvasTool: allowCanvas,
    enableExternalTools: allowExternal,
    forceCanvasDraw: draw,
    activeWhispers: allowExtras ? context.activeWhispers : undefined,
    openingTopic,
    todayStatus: allowExtras && !context.openingTopic ? context.todayStatus : null,
    skipIntroduction:
      !allowExtras || !!context.openingTopic || style?.kind !== 'chat' || draw || context.skipIntroduction,
  });
  let systemPrompt =
    mode === 'urgent'
      ? prompt +
        '\n当前表达可能涉及人身安全，尚未确认安全。只围绕眼前的安全回应，简短安抚，确认当下是否安全，鼓励立即找身边可信赖的大人陪伴。不能替对方联系任何人。不要询问姓名、位置、联系方式或事件细节，不要提及画图，不要扮演冒险剧情或转移话题。若信息不足，温和确认，不猜测发生了什么。'
      : style?.instruction
        ? prompt + '\n【本轮表达】' + style.instruction
        : prompt;
  if (ordinary && input.spoken) {
    systemPrompt += '\n【语音理解】这句话来自语音转写，可能有近音字、漏字或断句错误。结合刚才的话题和孩子最新的纠正理解。意思明确就自然接话，不复述错词、不点评发音。尊重孩子的新话题、自创名字和否定，不硬套上文。涉及受伤、欺负或求助时保留原意，优先确认安全。';
    systemPrompt += '\n只有歧义影响回应时才澄清。先接住听懂的部分，允许提问时用角色口吻只确认一个关键词。孩子说你听错了就简短认错，按纠正接着聊。不要求整句重说，不连续追问，不把猜测当事实。';
  }
  const review =
    mode === 'urgent'
      ? {
          ...safetyReview,
          fallback: input.continuing
            ? '我还在听。先顾好自己的安全，身边有信任的大人能过来陪你吗？'
            : safetyReview.fallback,
        }
      : mode === 'wrapup'
        ? {
            fallback: input.bedtimeActive
              ? '到休息时间了，明天再聊。晚安！'
              : '我们休息一下，让眼睛也歇一歇，下次再聊吧。',
            accept: (reply: string) =>
              /休息|晚安|下次|明天|再见|睡觉|歇一歇/u.test(reply) && !/画|马上|立刻|[?？]/u.test(reply),
          }
        : undefined;
  const defaultExpression: CharacterExpression =
    style?.kind === 'comfort' ? 'comforting' : style?.kind === 'listen' ? 'idle' : 'happy';
  return {
    mode,
    answeringInvitation,
    systemPrompt,
    allowCanvas,
    allowExternal,
    fixedReply,
    review,
    defaultExpression,
    listeningOnly: style?.kind === 'listen',
  };
}

function declinesCanvas(text: string): boolean {
  return /(?:不想让你|不需要|不用|不要|别|先不|停止|取消)(?:再|给我|帮我|你|继续|替我|让你|去)*(?:画|绘制|做图|做[个张]图|打开画布|(?:给故事|给这个故事)?配(?:一?张|个)?图)/u.test(
    text,
  );
}
