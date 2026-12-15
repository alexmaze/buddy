import { useEffect, useRef, useState } from 'react';
import type { ManagerMessageDTO } from '@buddy/shared';
import { Bot, Loader2, Send, Sparkles, Trash2, Wrench } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';

interface ManagerChatTabProps {
  pinToken: string;
  childId: string;
  childName: string;
  onWhispersChanged?: () => void;
}

const QUICK_PROMPTS = [
  '大宝这周情绪和聊天近况怎么样？',
  '最近对什么科普话题最感兴趣？',
  '安排奥特曼这周多鼓励他克服怕黑',
  '查看目前有哪些进行中的悄悄话',
];

export function ManagerChatTab({
  pinToken,
  childId,
  childName,
  onWhispersChanged,
}: ManagerChatTabProps) {
  const [messages, setMessages] = useState<ManagerMessageDTO[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const loadMessages = async () => {
    const res = await api.getManagerMessages(pinToken, childId);
    setMessages(res.messages);
  };

  useEffect(() => {
    void loadMessages();
  }, [pinToken, childId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSend = async (text?: string) => {
    const content = (text ?? draft).trim();
    if (!content || sending) return;
    setDraft('');
    setSending(true);
    try {
      const res = await api.sendManagerMessage(pinToken, childId, content);
      setMessages((prev) => [...prev, res.userMessage, res.replyMessage]);
      if (
        res.replyMessage.toolActions.some(
          (a) => a.tool === 'create_whisper' || a.tool === 'archive_whisper',
        )
      ) {
        onWhispersChanged?.();
      }
    } finally {
      setSending(false);
    }
  };

  const handleClear = async () => {
    await api.clearManagerMessages(pinToken, childId);
    setMessages([]);
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Bot className="h-5 w-5 text-sky-500" />
            角色管理者 AI（幕后管家）
          </CardTitle>
          <CardDescription>
            了解 {childName} 的成长近况，或一句话直接安排/归档悄悄话。此对话完全独立存储，绝不进入任何角色记忆。
          </CardDescription>
        </div>
        {messages.length > 0 && (
          <Button variant="ghost" size="sm" onClick={() => void handleClear()} className="text-slate-400">
            <Trash2 className="h-4 w-4" />
            清空记录
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Quick Prompt Chips */}
        <div className="flex flex-wrap gap-2">
          {QUICK_PROMPTS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={sending}
              onClick={() => void handleSend(q)}
              className="rounded-full border border-sky-200 bg-sky-50/60 px-3 py-1.5 text-xs font-medium text-sky-800 transition hover:bg-sky-100 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="mr-1 inline h-3 w-3 text-sky-500" />
              {q}
            </button>
          ))}
        </div>

        {/* Message List */}
        <div className="h-[380px] space-y-3 overflow-y-auto rounded-2xl border border-slate-100 bg-slate-50/70 p-4">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center text-sm text-slate-400">
              <Bot className="mb-2 h-10 w-10 text-slate-300" />
              <p>你好！我是所有伙伴的幕后管家。</p>
              <p className="mt-1 text-xs">
                你可以直接问我“最近情绪怎么样”，或说“让奥特曼这周多鼓励他克服怕黑”。
              </p>
            </div>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.role === 'parent' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                    m.role === 'parent'
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-200 bg-white text-slate-800 shadow-2xs'
                  }`}
                >
                  {m.content}
                </div>
                {m.toolActions.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {m.toolActions.map((act, i) => (
                      <Badge key={i} variant="secondary" className="text-[11px] font-medium">
                        <Wrench className="mr-1 h-3 w-3 text-emerald-600" />
                        {act.summary}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
          {sending && (
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              管理者 AI 正在查阅档案并处理...
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Input Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSend();
          }}
          className="flex gap-2"
        >
          <Input
            placeholder="输入想了解的情况，或直接吩咐安排悄悄话..."
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            disabled={sending}
          />
          <Button type="submit" disabled={sending || !draft.trim()}>
            <Send className="h-4 w-4" />
            发送
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
