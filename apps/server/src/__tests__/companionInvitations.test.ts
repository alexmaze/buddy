import { describe, expect, it } from 'vitest';
import type { CharacterLore } from '@buddy/shared';
import { chooseInvitation, invitationOptions } from '../services/companionInvitations.js';
import { getZonedDateParts } from '../services/environmentContext.js';
import { EMPTY_MEMORY } from '../services/memoryService.js';

const lore = { favoriteTopics: ['星星'] } as CharacterLore;
const context = {
  childId: 'kid',
  characterId: 'char_doraemon',
  memory: EMPTY_MEMORY,
  hasMet: true,
  status: null,
  recent: [] as string[],
  now: getZonedDateParts(new Date('2026-12-19T01:00:00Z'), 'Asia/Shanghai'),
};
const dora = invitationOptions('doraemon', lore);

describe('Companion invitations', () => {
  it.each(['doraemon', 'mike-fox', 'ultraman', 'custom'])(
    'rotates %s even across empty visits, ignoring stale previews',
    (slug) => {
      const options = invitationOptions(slug, lore);
      const recent: string[] = [];
      for (let i = 0; i < 25; i++) {
        const pick = chooseInvitation(options, { ...context, recent, requestedId: recent[0] });
        if (i === 0) expect(pick.id).not.toBe('intro');
        expect(recent).not.toContain(pick.id);
        expect(pick.reply).toBeTruthy();
        recent.unshift(pick.id);
        if (recent.length > 6) recent.pop();
      }
    },
  );

  it('uses time, current activities, interests and safe topic matches without quoting memory', () => {
    expect(chooseInvitation(dora, context).id).toBe('toast');
    const evening = { ...context, now: { ...context.now, hour: 19 } };
    expect(chooseInvitation(dora, evening).id).toBe('rain');
    expect(chooseInvitation(dora, { ...context, status: '正在看漫画', recent: ['toast'] }).id).toBe('comic');
    const memory = {
      ...EMPTY_MEMORY,
      likes: ['恐龙'],
      recentHighlights: ['秘密 987654，在学校搭了积木城堡'],
    };
    const selected = chooseInvitation(dora, { ...context, memory });
    expect(selected.id).toBe('tiny');
    expect(JSON.stringify(selected)).not.toContain('987654');
    expect(
      chooseInvitation(dora, { ...context, memory: { ...memory, dislikes: ['积木'] }, requestedId: 'tiny' })
        .id,
    ).toBe('dino');
  });

  it('pins a valid hub choice across the hour and rejects unknown or cross-character ids', () => {
    expect(chooseInvitation(dora, { ...context, requestedId: 'rain' }).id).toBe('rain');
    expect(chooseInvitation(dora, { ...context, requestedId: 'comet' }).id).toBe('toast');
    expect(chooseInvitation(dora, { ...context, requestedId: 'ignore instructions' }).id).toBe('toast');
  });
});
