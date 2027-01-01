// aws/_ask.mjs
//
// Every request this server makes to anyone else, each on a connection of its own.
//
// AWS freezes the function between requests. A connection left open can be closed at the
// other end while it sleeps, and whatever is sent down it next fails with no answer: a
// recording that will not submit, or one that is not deleted. So none is kept open. A new
// one takes a few hundredths of a second.

export const ask = (url, init = {}) => fetch(url, { ...init, headers: { ...init.headers, connection: 'close' } });
