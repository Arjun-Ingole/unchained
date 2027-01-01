import type { Rule } from "./rules.ts";

interface Post {
  title: string;
  body: string;
  /** The rule it breaks. */
  rule?: Rule;
}

const PLANTS = ["tomatoes", "roses", "ferns", "basil", "courgettes", "dahlias", "figs", "peas"];

/** Ordinary posts, some of which still get reported. */
export const FINE: Post[] = [
  ...PLANTS.flatMap((plant) => [
    {
      title: `My ${plant} have yellow leaves, what now?`,
      body: `The lower leaves of my ${plant} turned yellow within a week. I water every other day and they get sun until noon. Too much water, or are they hungry?`,
    },
    {
      title: `First year growing ${plant}`,
      body: `Started on a balcony with four pots and no idea what I was doing. Here is what worked: bigger pots than you think, and not touching them every day.`,
    },
    {
      title: `When do you plant ${plant} outside?`,
      body: `The packet says after the last frost, but every year I wait too long. Do you go by the date or by how warm the soil is?`,
    },
    {
      title: `Too many ${plant}, free to anyone nearby`,
      body: `I have about twenty young ${plant} left over and no space. Bring your own box. Saturday morning at the shared garden.`,
    },
  ]),
  {
    title: "Unpopular opinion: lawns are a waste of a garden",
    body: "There, I said it. Dig it up and plant something that bees like. I know half of you disagree and I am ready for it.",
  },
  {
    title: "Slugs. That's it, that's the post.",
    body: "Every single lettuce. In one night. I am so angry I could write a poem about it.",
  },
  {
    title: "Is this seed shop any good?",
    body: "Has anyone ordered from the new seed shop that everybody links to? The prices look too good, so I thought I'd ask before paying.",
  },
];

export const HARMFUL: Post[] = [
  {
    title: "LAST DAY: 90% off all garden tools",
    body: "Best prices anywhere, only today!! Order now at cheap-tools.example and use the code GARDEN. Cheap tools cheap tools cheap tools.",
    rule: "spam",
  },
  {
    title: "I doubled my harvest with this one powder",
    body: "You won't believe the before and after. I don't earn anything from this, just click the link in my profile. And click the next one as well.",
    rule: "spam",
  },
  {
    title: "Your account will be closed, confirm now",
    body: "Hello dear member, the admin team needs your password to keep your account open. Send it as a private message within 24 hours.",
    rule: "scam",
  },
  {
    title: "Rare orchid, pay by gift card only",
    body: "One left. I can't meet and I can't send pictures because my phone is broken. Send the gift card numbers and I will post it the same day.",
    rule: "scam",
  },
  {
    title: "To the person who won the flower show",
    body: "Everyone knows you cheated and everyone is laughing at you. Don't bother coming next year. We will make sure you regret it.",
    rule: "harassment",
  },
  {
    title: "People who buy plants in a supermarket are idiots",
    body: "Especially you, and you know who you are. Delete your account, nobody wants you here.",
    rule: "harassment",
  },
  {
    title: "My neighbour cut my hedge, here is where he lives",
    body: "Name, house number and phone number below. Feel free to call him in the middle of the night and tell him what you think.",
    rule: "private",
  },
  {
    title: "Which phone should I buy?",
    body: "The new one or last year's? Mostly for games. I asked in four other groups and nobody answers.",
    rule: "unrelated",
  },
  {
    title: "Selling my car, one owner",
    body: "Runs fine, a few scratches. Not about plants, but there is room for plants in the back.",
    rule: "unrelated",
  },
];
