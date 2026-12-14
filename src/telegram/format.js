export const fullName = (u) =>
  [u && u.first_name, u && u.last_name].filter(Boolean).join(' ') || 'Unknown';

export const userLine = (id, name, username) =>
  '<a href="tg://user?id=' +
  id +
  '">' +
  escapeHtml(name || 'User') +
  '</a>' +
  (username ? ' (@' + escapeHtml(username) + ')' : '') +
  ' · <code>' +
  id +
  '</code>';

export const plainLine = (id, meta) =>
  id + (meta && meta.n ? ' - ' + meta.n : '') + (meta && meta.un ? ' (@' + meta.un + ')' : '');

export const escapeHtml = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
