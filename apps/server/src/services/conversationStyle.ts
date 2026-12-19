/** Only explicit listening requests carry forward. Other directions apply to this turn. */
export interface ConversationState {
  listeningOnly: boolean;
  lastReplyAskedQuestion: boolean;
}

const directions = {
  listen:
    '【只听】用 [expr:idle] 或 [expr:comforting]。用一句很短的话表示在听，或轻轻回应对方刚提到的一个细节。不要建议、追问、分析、替对方下结论，也不必每次都说“我在听”。',
  comfort:
    '【陪伴】用 [expr:comforting]。回应这件事里让对方难受的那个细节，允许对方停下。最多两句。不要建议、追问、转移话题或要求再试一次。',
  advice:
    '【一起想办法】只给一个能直接试的小动作，最多补一句原因。别把几个步骤挤进一句。若对方明确要多个办法，按要求的数量给。',
  answer:
    '【直接回答】先核对事实，第一句就说准确结论，不能故意说错再改口。通常用一两句、四十字内说清楚。除非确实缺少关键信息，不反问、不出题。例子最多一个，不主动扩展到别的问题。',
  play: '【互动】直接开始，不复述规则。轮流玩时一次只进行一步，把下一步留给对方。猜谜时优先选一种常见的生活物品，核对两条具体特征，让谜底唯一。不提前揭晓，不阻止对方猜。',
  story:
    '【讲故事】用自己的口吻直接讲，默认只讲一件小事，三到五句、一百字左右，讲到结尾就停。不加开场白和寓意。对方指定的长度、情节或接龙规则优先。',
  pause:
    '【暂停】停下刚才的活动，不继续讲、不出题、不公布谜底。简短回应，尊重对方想换话题或休息的意思。',
  goodbye: '【告别】简短道别就停，不提新话题，不追问，不挽留。',
  chat: '',
};

export function conversationStyle(text: string, previous?: ConversationState, drawing = false) {
  const listen =
    /(?:只|光|先|就)(?:想让你|想请你|想你|要你)?听我(?:说|讲|聊)|(?:别|不要|不用|不想听)(?:再|给我|提|你)*(?:建议|出主意|讲道理)|只想(?:说说|吐槽|倾诉)/u.test(
      text,
    );
  const pause =
    /(?:别|不要|不想|不|先不)(?:再|继续)?(?:玩|猜|讲故事|听故事|讲|出题|考我)(?:了|啦|吧|下去|游戏|猜谜|[，。！,!?？]|$)/u.test(
      text,
    );
  const goodbye = /(?:再见|拜拜|晚安|先不聊了|下次再聊|我去睡了)[啦咯了呀吧哦啊!！。~～\s]*$/u.test(
    text,
  );
  const oneSentence =
    !/(?:别|不要|不用|不能)只.{0,2}[一1]句/u.test(text) &&
    /(?:只|就|用|限|简短)(?:说|要|答|用|回|讲|给我)?[一1]句|一句话(?:说|解释|告诉|回答|就够)/u.test(
      text,
    );
  const noQuestion = /(?:别|不要|不想|不用)(?:再|反|追|提|你)*(?:问|考我)|直接告诉我|只要答案/u.test(
    text,
  );
  const wantsHelp =
    /(?:我|应该|要|可以)怎么做|怎么办|怎么(?:解决|才能|让|改进)|给我.{0,6}(?:建议|办法|主意)|告诉我.{0,12}(?:办法|方法)|帮我想|教教?我/u.test(
      text,
    );
  const wantsGame =
    /(?:陪我|一起|来|想|我们)玩|猜谜|出(?:一|个|道|题){0,2}(?:谜|题)|考考我|问我一个|轮到你|接龙/u.test(
      text,
    );
  const wantsStory = /(?:讲|编|来|想听|续写)(?!了|过|完|的).{0,10}故事|接着讲|继续讲/u.test(text);
  const upset = /难过|委屈|伤心|失望|生气|烦死|泄气|害怕|紧张|不开心|好烦|想哭|很孤单|不想再/u.test(
    text,
  );
  const sharing = upset && /我|心里|真的好|好难过|好伤心|好想哭/u.test(text);
  const asks =
    /为什么|为啥|是什么|怎么回事|怎么会|告诉我|请解释|怎么做|[吗呢么][？?。\s]*$|[？?]$/u.test(text);
  const newRequest =
    drawing ||
    wantsHelp ||
    wantsGame ||
    wantsStory ||
    oneSentence ||
    /换个话题|说点别的|你可以说|你说吧|你觉得|你怎么看/u.test(text) ||
    (asks && !sharing);

  function choose(): keyof typeof directions {
    if (goodbye) return 'goodbye';
    if (drawing) return wantsStory ? 'story' : 'chat';
    if (listen || (previous?.listeningOnly && !newRequest)) return 'listen';
    if (pause && !wantsHelp && !/换个话题|给我讲|教我|我们来/u.test(text)) return 'pause';
    if (wantsStory) return 'story';
    if (wantsGame) return 'play';
    if (wantsHelp) return 'advice';
    if (sharing || (upset && !asks)) return 'comfort';
    if (asks || oneSentence) return 'answer';
    return 'chat';
  }
  const kind = choose();
  const quiet = kind === 'listen' || kind === 'comfort' || kind === 'goodbye' || kind === 'pause';
  const hints = [directions[kind]];
  if (!quiet && !oneSentence && !drawing && /详细|仔细讲|展开讲|一步一步/u.test(text)) {
    hints.push('对方要详细解释，可以多说几句，按顺序讲清楚。');
  }
  if (kind === 'chat' && /成功了|做到了|终于.{0,8}好了|我赢了/u.test(text)) {
    hints.push('只为对方说出的成果开心。没有听到具体做法时，不归功于任何方法，不补充外观和过程。');
  }
  if (oneSentence) hints.push('只说一句，二十字以内，给出最短的完整答案，不加开场、对比或追问。');
  if (noQuestion || (previous?.lastReplyAskedQuestion && kind === 'chat' && !drawing)) {
    hints.push('这一轮用陈述句接话，不向对方提问。');
  }
  return {
    kind,
    quiet,
    oneSentence,
    instruction: hints.filter(Boolean).join(''),
  };
}
