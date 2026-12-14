import { api } from './api.js';
import { closeConversation, refreshChat, refreshConversation, rotateKey } from './chat.js';
import { safetyNumber } from './crypto.js';
import { convById, convTitle, memberOf, onlineOf, peerOf, removeConversation, state, upsertConversation } from './store.js';
import { avatar, confirmDialog, copyText, h, icon, openModal, toast } from './util.js';

function roleTag(role) {
  if (role === 'owner') return h('span', { class: 'role-tag role-tag--owner' }, 'owner');
  if (role === 'admin') return h('span', { class: 'role-tag role-tag--admin' }, 'admin');
  return null;
}

async function loadSafety(conversation, target) {
  try {
    const data = await api.get(`/api/conversations/${conversation.id}/keys?epoch=${conversation.keyEpoch}`);
    if (!data.members.length) {
      target.textContent = 'No encryption keys yet.';
      return;
    }
    const number = await safetyNumber(data.members.map((member) => member.publicKey));
    target.textContent = number;
    target.title = 'Compare this code with the other members out of band.';
  } catch {
    target.textContent = 'Could not load the safety number.';
  }
}

export function openGroupInfo(conversationId) {
  const conversation = convById(conversationId);
  if (!conversation) return;
  const body = h('div');
  const modal = openModal({ title: conversation.kind === 'group' ? 'Group details' : 'Conversation details', body, wide: false });

  const refresh = async () => {
    const fresh = await refreshConversation(conversationId);
    if (fresh) {
      conversation.name = fresh.name;
      conversation.avatar = fresh.avatar;
      conversation.members = fresh.members;
      conversation.ownerId = fresh.ownerId;
      conversation.muted = fresh.muted;
      conversation.keyEpoch = fresh.keyEpoch;
    }
    render();
    refreshChat();
  };

  const render = () => {
    body.replaceChildren();
    const me = memberOf(conversation, state.user.id);
    const admin = me && (me.role === 'owner' || me.role === 'admin');
    const owner = me && me.role === 'owner';
    const peer = peerOf(conversation);

    const head = h('div', { class: 'group-head' },
      avatar(conversation.kind === 'group' ? { id: conversation.id, displayName: convTitle(conversation), avatar: conversation.avatar } : peer, 64),
      h('div', { class: 'group-head__meta' },
        h('h3', {}, convTitle(conversation)),
        h('p', {}, conversation.kind === 'group'
          ? `${conversation.members.length} of 1,024 members`
          : `@${peer?.username || ''}${onlineOf(peer?.id) ? ' · online' : ''}`),
        peer?.rotur ? h('span', { class: 'badge badge--rotur' }, `Rotur @${peer.rotur.username}`) : null));

    body.append(head);

    if (conversation.kind === 'group') {
      const nameInput = h('input', { class: 'input', value: conversation.name || '', maxlength: 60, disabled: !admin });
      const saveName = h('button', { class: 'btn btn--sm btn--primary', disabled: !admin }, 'Save');
      saveName.addEventListener('click', async () => {
        if (!nameInput.value.trim()) { toast('Group name cannot be empty.', 'error'); return; }
        try {
          const data = await api.patch(`/api/conversations/${conversation.id}`, { name: nameInput.value.trim() });
          upsertConversation(data.conversation);
          conversation.name = data.conversation.name;
          toast('Group renamed', 'success');
          await refresh();
        } catch (error) { toast(error.message, 'error'); }
      });
      body.append(h('div', { class: 'field' }, h('label', {}, 'Group name'), h('div', { class: 'row' }, nameInput, saveName)));
      if (admin) {
        const file = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
        file.addEventListener('change', async () => {
          const chosen = file.files?.[0];
          if (!chosen) return;
          try {
            const uploaded = await api.upload(chosen);
            await api.patch(`/api/conversations/${conversation.id}`, { avatar: uploaded.url });
            toast('Group photo updated', 'success');
            await refresh();
          } catch (error) { toast(error.message, 'error'); }
        });
        const change = h('button', { class: 'btn btn--sm btn--ghost' }, icon('camera', 15), 'Change group photo');
        change.addEventListener('click', () => file.click());
        body.append(h('div', { class: 'row' }, change, file));
      }
      body.append(h('div', { class: 'divider' }));

      const memberList = h('div', { class: 'list' });
      for (const member of conversation.members) {
        const actions = h('div', { class: 'member-row__actions' });
        if (owner && member.id !== state.user.id && member.role !== 'owner') {
          actions.append(h('button', {
            class: 'icon-btn icon-btn--sm', title: member.role === 'admin' ? 'Demote to member' : 'Make admin',
            onclick: async () => {
              try {
                await api.post(`/api/conversations/${conversation.id}/members/${member.id}/role`, { role: member.role === 'admin' ? 'member' : 'admin' });
                toast(member.role === 'admin' ? 'Demoted to member' : 'Promoted to admin', 'success');
                await refresh();
              } catch (error) { toast(error.message, 'error'); }
            },
          }, icon('shield', 15)));
        }
        if (admin && member.id !== state.user.id && member.role !== 'owner') {
          actions.append(h('button', {
            class: 'icon-btn icon-btn--sm', title: 'Remove from group',
            onclick: async () => {
              const ok = await confirmDialog({
                title: `Remove ${member.displayName || member.username}?`,
                message: 'They will stop receiving new messages. The encryption key will be rotated.',
                confirmText: 'Remove', danger: true,
              });
              if (!ok) return;
              try {
                await api.del(`/api/conversations/${conversation.id}/members/${member.id}`);
                toast('Member removed', 'success');
                await refresh();
                try { await rotateKey(convById(conversation.id)); } catch { /* rotation is best effort */ }
              } catch (error) { toast(error.message, 'error'); }
            },
          }, icon('user-minus', 15)));
        }
        memberList.append(h('div', { class: 'member-row' },
          h('div', { style: { position: 'relative' } }, avatar(member, 34),
            onlineOf(member.id) ? h('span', { class: 'dot-online', style: { position: 'absolute', right: '-1px', bottom: '-1px' } }) : null),
          h('div', { class: 'member-row__main' },
            h('div', { class: 'member-row__name' }, member.displayName || member.username,
              member.id === state.user.id ? h('span', { class: 'small muted' }, '(you)') : null,
              roleTag(member.role)),
            h('div', { class: 'member-row__sub' }, `@${member.username}${member.rotur ? ' · Rotur' : ''}`)),
          actions));
      }
      body.append(h('div', { class: 'section-title' }, 'Members'), memberList);
      if (admin) {
        const add = h('button', { class: 'btn btn--sm btn--ghost' }, icon('user-plus', 15), 'Add members');
        add.addEventListener('click', () => openAddMembers(conversation, refresh));
        body.append(h('div', { class: 'row', style: { marginTop: '8px' } }, add));
      }
      body.append(h('div', { class: 'divider' }));
    } else if (peer) {
      if (peer.bio) body.append(h('div', { class: 'settings-card' }, h('div', { class: 'hint' }, peer.bio)));
      body.append(h('div', { class: 'kv' }, h('span', { class: 'kv__k' }, 'Username'), h('span', { class: 'kv__v' }, `@${peer.username}`)));
      if (peer.rotur) body.append(h('div', { class: 'kv' }, h('span', { class: 'kv__k' }, 'Rotur'), h('span', { class: 'kv__v' }, `@${peer.rotur.username}`)));
      body.append(h('div', { class: 'divider' }));
    }
    body.append(encryptionSection(conversation, admin));
    body.append(actionsSection(conversation, me, admin, owner, modal));
  };

  const encryptionSection = (conversation, admin) => {
    const safety = h('div', { class: 'safety' }, 'Loading safety number…');
    loadSafety(conversation, safety);
    const wrap = h('div', { class: 'settings-card' },
      h('div', { class: 'settings-card__head' }, h('h4', {}, icon('lock', 15), ' Encryption'), h('span', { class: 'badge' }, `epoch ${conversation.keyEpoch}`)),
      safety,
      h('div', { class: 'hint' }, 'Compare this code with the others to be sure nobody is in the middle.'),
      admin && conversation.kind === 'group'
        ? h('button', {
          class: 'btn btn--sm btn--ghost',
          onclick: async () => {
            try {
              await rotateKey(convById(conversation.id));
              toast('Encryption key rotated', 'success');
              await refresh();
            } catch (error) { toast(error.message, 'error'); }
          },
        }, icon('rotate', 15), 'Rotate key')
        : null);
    return wrap;
  };

  const actionsSection = (conversation, me, admin, owner, modal) => {
    const wrap = h('div', { class: 'settings-card' });
    const mute = h('input', { type: 'checkbox' });
    mute.checked = Boolean(conversation.muted);
    mute.addEventListener('change', async () => {
      try {
        await api.post(`/api/conversations/${conversation.id}/mute`, { muted: mute.checked });
        conversation.muted = mute.checked;
        toast(mute.checked ? 'Muted' : 'Unmuted', 'success');
        refreshChat();
      } catch (error) { toast(error.message, 'error'); }
    });
    wrap.append(h('label', { class: 'switch' }, mute, 'Mute this conversation'));

    if (conversation.kind === 'group') {
      const inviteBtn = h('button', { class: 'btn btn--sm btn--ghost' }, icon('link', 15), 'Create invite link');
      const inviteBox = h('div', {});
      inviteBtn.addEventListener('click', async () => {
        inviteBtn.disabled = true;
        try {
          const data = await api.post(`/api/conversations/${conversation.id}/invites`);
          const url = `${location.origin}/#/join/${data.code}`;
          const input = h('input', { class: 'input', value: url, readonly: true });
          inviteBox.replaceChildren(h('div', { class: 'invite-box' }, input,
            h('button', { class: 'btn btn--sm btn--primary', onclick: () => copyText(url) }, icon('copy', 14), 'Copy')));
        } catch (error) { toast(error.message, 'error'); }
        finally { inviteBtn.disabled = false; }
      });
      wrap.append(h('div', { class: 'row' }, inviteBtn), inviteBox);

      const leave = h('button', { class: 'btn btn--sm btn--danger' }, 'Leave group');
      leave.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Leave this group?',
          message: 'You will stop receiving messages. You can rejoin with an invite link.',
          confirmText: 'Leave', danger: true,
        });
        if (!ok) return;
        try {
          await api.post(`/api/conversations/${conversation.id}/leave`);
          removeConversation(conversation.id);
          modal.close();
          closeConversation();
          toast('You left the group');
        } catch (error) { toast(error.message, 'error'); }
      });
      wrap.append(h('div', { class: 'row', style: { marginTop: '8px' } }, leave));
      if (owner) {
        const del = h('button', { class: 'btn btn--sm btn--danger' }, 'Delete group');
        del.addEventListener('click', async () => {
          const ok = await confirmDialog({
            title: 'Delete this group?',
            message: 'Every member loses the conversation. This cannot be undone.',
            confirmText: 'Delete group', danger: true,
          });
          if (!ok) return;
          try {
            await api.del(`/api/conversations/${conversation.id}`);
            removeConversation(conversation.id);
            modal.close();
            closeConversation();
            toast('Group deleted');
          } catch (error) { toast(error.message, 'error'); }
        });
        wrap.append(h('div', { class: 'row', style: { marginTop: '6px' } }, del));
      }
    } else if (me?.role === 'owner') {
      const del = h('button', { class: 'btn btn--sm btn--danger' }, 'Delete conversation');
      del.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Delete this conversation?',
          message: 'It disappears for both people. This cannot be undone.',
          confirmText: 'Delete', danger: true,
        });
        if (!ok) return;
        try {
          await api.del(`/api/conversations/${conversation.id}`);
          removeConversation(conversation.id);
          modal.close();
          closeConversation();
          toast('Conversation deleted');
        } catch (error) { toast(error.message, 'error'); }
      });
      wrap.append(h('div', { class: 'row', style: { marginTop: '8px' } }, del));
    }
    return wrap;
  };

  render();
  return modal;
}

function openAddMembers(conversation, onDone) {
  const input = h('input', { class: 'input', placeholder: 'Search by username', type: 'search' });
  const results = h('div', { class: 'list' });
  const modal = openModal({ title: 'Add members', body: h('div', {}, input, results), small: true });
  const search = async () => {
    const query = input.value.trim();
    results.replaceChildren();
    if (!query) return;
    const data = await api.get(`/api/users/search?q=${encodeURIComponent(query)}`);
    if (!data.users.length) {
      results.append(h('div', { class: 'popover__empty' }, 'No people found.'));
      return;
    }
    for (const user of data.users) {
      const already = conversation.members.some((member) => member.id === user.id);
      results.append(h('button', {
        class: 'list-row list-row--button', disabled: already,
        onclick: async () => {
          try {
            const result = await api.post(`/api/conversations/${conversation.id}/members`, { usernames: [user.username] });
            upsertConversation(result.conversation);
            toast(`${user.username} added`, 'success');
            modal.close();
            await onDone();
          } catch (error) { toast(error.message, 'error'); }
        },
      }, avatar(user, 32),
      h('div', { class: 'list-row__main' },
        h('div', { class: 'list-row__title' }, user.displayName || user.username),
        h('div', { class: 'list-row__sub' }, `@${user.username}`)),
      h('span', { class: 'small muted' }, already ? 'In group' : 'Add')));
    }
  };
  input.addEventListener('input', () => { clearTimeout(input._timer); input._timer = setTimeout(search, 200); });
  search();
  setTimeout(() => input.focus(), 40);
  return modal;
}
