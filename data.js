// Comfort Zone Passport — shared content.
// This file is used by BOTH the app (in the browser) and the Cloudflare Worker
// (for the "Today's challenge" notification), so they always agree.

export const APP_NAME = 'Comfort Zone Passport';

export const STAMPS_PER_LEVEL = 5;

export const LEVELS = [
  {
    n: 1,
    name: 'Departure',
    place: 'The Local Café',
    tagline: 'Tiny hellos. Warm up the engine.',
    challenges: [
      'Say "good morning" to a cashier or barista and ask how their day is going.',
      'Make eye contact and smile at three strangers today.',
      'Ask a store employee to help you find something, even if you could find it yourself.',
      'Give a stranger a genuine compliment on something they chose (shoes, bag, dog).',
      'Order something you have never tried, and ask the staff what they recommend.',
    ],
  },
  {
    n: 2,
    name: 'Small Talk Bay',
    place: 'The Harbor Market',
    tagline: 'Little conversations, no stakes.',
    challenges: [
      'Comment on something you share with someone in line (the wait, the weather, the music).',
      'Call a business on the phone instead of texting or booking online.',
      'Ask someone nearby for a recommendation: a book, a café, a podcast.',
      'Return or exchange something at a store, calmly and politely.',
      'Hold a 2-minute conversation with a coworker or classmate you rarely talk to.',
    ],
  },
  {
    n: 3,
    name: 'Speak-Up Summit',
    place: 'The Mountain Pass',
    tagline: 'Your voice takes up space.',
    challenges: [
      'Ask a question or share one thought out loud in a class, meeting or group.',
      'Politely send back food or a drink that is not what you ordered.',
      'Ask for a small discount, an upgrade or a favor. The worst answer is "no."',
      'Sit in the front row, or take the seat in the middle instead of the edge.',
      'Disagree respectfully with someone, and explain your view in one or two sentences.',
    ],
  },
  {
    n: 4,
    name: 'Solo Island',
    place: 'The Open Coast',
    tagline: 'Be seen, on your own.',
    challenges: [
      'Eat a meal alone at a restaurant or café, with no phone on the table.',
      'Go to an event, class or meetup alone.',
      'Ask a stranger to take your photo somewhere public.',
      'Wear something a little bolder than usual and own it all day.',
      'Try a beginner class where you will look a bit awkward (dance, climbing, art).',
    ],
  },
  {
    n: 5,
    name: 'Connection City',
    place: 'The Grand Station',
    tagline: 'Turn strangers into people you know.',
    hasIntro: true,
    challenges: [
      'Introduce yourself to someone new using your 20-second intro.',
      'Start a conversation with a stranger and keep it going for 5 minutes.',
      'Walk up to a small group at an event and join the conversation.',
      'Invite a coworker, classmate or acquaintance for a coffee or a walk.',
      'Ask someone you clicked with for their number or social, to stay in touch.',
    ],
    starters: [
      'What brings you here today?',
      'How do you know the host / the people here?',
      'What has been the best part of your week so far?',
      'Are you working on anything you are excited about lately?',
      'Any good food spots around here you would recommend?',
      'What do you do when you are not doing this?',
      'Have you been to one of these before? What is it usually like?',
      'Read anything, or watched anything, good recently?',
      'If you had a free Sunday, what would you do with it?',
      'What is something you are looking forward to?',
    ],
  },
  {
    n: 6,
    name: 'Horizon',
    place: 'The Far Shore',
    tagline: 'Lead, host, and be fully you.',
    challenges: [
      'Host a small get-together: a meal, a game night or a walk with a few people.',
      'Give a short toast, talk or presentation in front of a group.',
      'Organize an outing and invite people to it.',
      'Ask for something big: feedback, a raise, a role, a mentor.',
      'Share something real and personal with a friend: a fear, a hope, a goal.',
    ],
  },
];

// Rotating prompts that invite you to see your day like a traveler would.
export const TRAVEL_PROMPTS = [
  'If you were a tourist in your own life today, what would you want to try?',
  'Travel-you talks to locals. Who is one "local" you could say hi to today?',
  'Travel-you gets a little lost on purpose. Where could you take a new route?',
  'Travel-you does not know anyone here, and that is the fun. Who could you meet?',
  'Travel-you collects stories, not perfect moments. What story could today give you?',
  'Travel-you orders the local special. What is today\'s "local special" for you?',
  'Travel-you asks for directions without overthinking it. What could you just ask?',
  'Travel-you says yes to the small detour. What could you say yes to today?',
  'Travel-you will never see these people again, so why not? Try it like that.',
  'Travel-you writes postcards. What would you want to tell future-you about today?',
  'Travel-you is curious, not judged. What are you curious about right now?',
  'Travel-you packs light. What worry could you leave at home today?',
];

export const MOODS = [
  { v: 1, emoji: '😣', label: 'Rough' },
  { v: 2, emoji: '😕', label: 'Meh' },
  { v: 3, emoji: '🙂', label: 'Okay' },
  { v: 4, emoji: '😊', label: 'Good' },
  { v: 5, emoji: '🤩', label: 'Great' },
];

// Things that commonly make a challenge hard, for quick tagging.
export const BLOCKERS = [
  'Overthinking',
  'Fear of judgment',
  'Low energy',
  'No opportunity',
  'Anxiety in my body',
  'Too busy',
  'Self-doubt',
  'Perfectionism',
];

// Day number (days since 1970-01-01) for a Y-M-D date, timezone-free.
export function dayNumber(y, m, d) {
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

// Which challenge (0–4) is "today's" for a level. Same answer in app and Worker.
export function dailyChallengeIndex(level, y, m, d, shuffle = 0) {
  const n = dayNumber(y, m, d) + level * 2 + shuffle;
  return ((n % STAMPS_PER_LEVEL) + STAMPS_PER_LEVEL) % STAMPS_PER_LEVEL;
}

export function dailyChallenge(level, y, m, d, shuffle = 0) {
  const L = LEVELS[Math.min(Math.max(level, 1), LEVELS.length) - 1];
  return L.challenges[dailyChallengeIndex(L.n, y, m, d, shuffle)];
}

export function travelPrompt(y, m, d) {
  return TRAVEL_PROMPTS[dayNumber(y, m, d) % TRAVEL_PROMPTS.length];
}
