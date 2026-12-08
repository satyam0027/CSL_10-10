# CureSoulLife.org site inventory

Generated from the local static tree on 8 December 2026. **54** public `index.html` pages (excluding `/app/`). Site produced by `scripts/render-site.mjs`. `node scripts/check-links.mjs` reports `pages 54` and `links ok`.

## URL continuity and 301s

| Change | Result |
|---|---|
| Inventory URLs from the prior 36-page catalogue | **All kept** (36/36). No renames. |
| New public routes since prior inventory | 18 added (see catalogue). |
| Removed public routes | None. |
| **301 redirects required** | **None.** No existing public URL was renamed or removed. |

New public routes (no 301 needed): `/academy`, `/academy/human-operating-system-education`, `/academy/learning-pathways`, `/ayurveda`, `/guidance/ayurveda-expert`, `/guidance/free-expert`, `/guidance/yoga-expert`, `/help`, `/login`, `/meditation`, `/membership/daily`, `/mentorship`, `/my-account`, `/programs/life-reset-check-in`, `/refund-cancellation`, `/register`, `/yoga`, `/yoga-ayurveda`.

## Shared chrome

| Item | How it is shared |
|---|---|
| Header / footer | `scripts/site-header.mjs` / `scripts/site-footer.mjs` via `shell()` in `scripts/render-site.mjs`. |
| Styles | Every public page loads `css/styles.css`. |
| Fonts | Google Fonts: Manrope + Newsreader. |
| Site JS | Every public page loads `js/main.js` with `defer`. |
| Favicon | `assets/favicon.svg`. |

## Analytics and Search Console

| Tag | Where |
|---|---|
| Google Tag Manager `GTM-WL45HBQ3` | First script in `<head>` on every public page via `shell()`. |
| GA4 `G-3SF371FSJL` | Loaded by the published GTM container (not hard-coded in HTML). Documented on the draft Privacy Policy page. |
| Google site verification | Homepage only: `PTow7dqA-rwD8YSM_1fAcxvvmANZutDRimZpK52on28`. |
| Custom GA4 events | `js/main.js` fires label-only events: `join_free`, `login`, `check_in`, `guidance_enquiry`, `notify_me`. Never sends assessment answers, health data, phone or email. |

## Indexing

| Rule | Status |
|---|---|
| Public pages | Crawlable: no `noindex` meta; titles, descriptions and canonicals present. |
| `robots.txt` | `Allow: /` and `Disallow: /app/`; sitemap named. |
| `sitemap.xml` | Public pages only (54 URLs). `/app/` excluded. |
| `/app/` member shell | `noindex,nofollow` on every app HTML page; out of sitemap. |

## Forms and interactive scripts

| Location | Forms | Client scripts |
|---|---|---|
| `/contact` and Notify Me / guidance enquiry embeds | `#enquiry-form` → `/api/enquiry` | Shared GTM + `js/main.js` |
| `/knowledge` | GET search `q` | Shared set |
| `/login`, `/register` | No fake auth forms (Coming Soon) | Shared set |

## Page catalogue

### Core institution

| File path | URL | Title | Meta description | Canonical | H1 | Forms | Scripts |
|---|---|---|---|---|---|---|---|
| `curesoullife/index.html` | `/curesoullife` | CureSoulLife \| Human Transformation Institution | Discover CureSoulLife, a Human Transformation Institution bringing together Ancient Wisdom, Modern Science and lived human experience through knowledge, frameworks and meaningful practice. | `https://curesoullife.org/curesoullife` | A Human Transformation Institution for a changing world. | — | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `human-operating-system/index.html` | `/human-operating-system` | Human Operating System™ \| Nine Dimensions of Human Life — CureSoulLife | Explore CureSoulLife's Human Operating System™ framework, including nine dimensions of human life, seven alignment principles and a practical approach to lifelong development. | `https://curesoullife.org/human-operating-system` | Understand the system. Explore the dimensions. Transform the way you live. | — | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `human-transformation/index.html` | `/human-transformation` | Human Transformation \| CureSoulLife | Explore human transformation as a lifelong journey of awareness, understanding, practice and contribution through Ancient Wisdom, Modern Science and lived experience. | `https://curesoullife.org/human-transformation` | Transformation is not becoming someone else. It is learning to understand and live more fully as yourself. | — | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `human-transformation/life-decoding/index.html` | `/human-transformation/life-decoding` | Life Decoding \| Understanding Your Patterns — CureSoulLife | Explore Life Decoding, a CureSoulLife framework for understanding recurring patterns, personal experiences and conscious choices through five conceptual dimensions. | `https://curesoullife.org/human-transformation/life-decoding` | Understand the patterns shaping your life. | — | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `index.html` | `/` | Understand Yourself. Transform Your Life. \| CureSoulLife | Explore a more conscious way of living through self-awareness, ancient wisdom, modern understanding and meaningful daily practices. | `https://curesoullife.org/` | Understand Yourself. Transform Your Life. | — | GTM-WL45HBQ3; inline dataLayer; `js/main.js`; Search Console verification |
| `knowledge/index.html` | `/knowledge` | Human Transformation Knowledge Hub \| CureSoulLife | Explore knowledge about human behaviour, wellbeing, inner development, relationships and conscious living through CureSoulLife's educational resources, research and practical learning. | `https://curesoullife.org/knowledge` | Understand more. Explore deeper. Live with greater awareness. | — | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `research/index.html` | `/research` | Research & Evidence \| CureSoulLife | Explore CureSoulLife's approach to research, Ancient Wisdom, Modern Science and responsible knowledge about human transformation, including evidence, limitations and ethical principles. | `https://curesoullife.org/research` | Curiosity opens questions. Integrity guides the search for understanding. | — | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |

### Experiences, guidance, programs

| File path | URL | Title | Meta description | Canonical | H1 | Forms | Scripts |
|---|---|---|---|---|---|---|---|
| `academy/human-operating-system-education/index.html` | `/academy/human-operating-system-education` | Human Operating System™ Education \| CureSoulLife Academy | Dedicated Human Operating System™ Education courses are Coming Soon. The framework page remains public. | `https://curesoullife.org/academy/human-operating-system-education` | Human Operating System™ Education | `#enquiry-form` → `/api/enquiry` | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `academy/index.html` | `/academy` | CureSoulLife Academy \| Courses Coming Soon | Public landing for the CureSoulLife Academy. Course library enrolment is Coming Soon. Framework pages remain freely readable. | `https://curesoullife.org/academy` | Learn. Understand. Transform. | `#enquiry-form` → `/api/enquiry` | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `academy/learning-pathways/index.html` | `/academy/learning-pathways` | Learning Pathways \| CureSoulLife Academy | Academy learning pathways are Coming Soon. Human Transformation and Knowledge remain freely readable. | `https://curesoullife.org/academy/learning-pathways` | Learning Pathways | `#enquiry-form` → `/api/enquiry` | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `ayurveda/index.html` | `/ayurveda` | Ayurveda \| CureSoulLife | Public Ayurveda topic page for lifestyle and wellness education. No consultation booking or price is published. | `https://curesoullife.org/ayurveda` | Ayurveda | `#enquiry-form` → `/api/enquiry` | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `experiences/index.html` | `/experiences` | Human Transformation Experiences \| CureSoulLife | Explore CureSoulLife's approach to guided practices, workshops, learning programmes and retreats designed to connect knowledge with lived human experience. | `https://curesoullife.org/experiences` | Some things are understood through knowledge. Others through experience. | — | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `experiences/retreats/index.html` | `/experiences/retreats` | Retreats & Immersive Experiences \| CureSoulLife | Explore CureSoulLife's approach to retreats, guided practices, reflection and immersive human transformation experiences. | `https://curesoullife.org/experiences/retreats` | A retreat is a pause. What you discover in that pause can stay with you. | — | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `experiences/stories/index.html` | `/experiences/stories` | Stories \| CureSoulLife | Published Google reviews from people who wrote about guidance, self-understanding and personal growth. Each reflection is one person's account. | `https://curesoullife.org/experiences/stories` | Real People. Personal Journeys. Meaningful Reflections. | — | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `guidance/ayurveda-expert/index.html` | `/guidance/ayurveda-expert` | Ayurveda & Lifestyle Guidance \| CureSoulLife | Ayurveda & Lifestyle Guidance landing. Free Initial Guidance is Coming Soon. No expert profiles or prices are published. | `https://curesoullife.org/guidance/ayurveda-expert` | Ayurveda & Lifestyle Guidance | `#enquiry-form` → `/api/enquiry` | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `guidance/free-expert/index.html` | `/guidance/free-expert` | Free Expert Guidance \| CureSoulLife | Free Expert Guidance is Coming Soon until experts are verified. No expert profiles are published. | `https://curesoullife.org/guidance/free-expert` | Free Expert Guidance | `#enquiry-form` → `/api/enquiry` | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `guidance/yoga-expert/index.html` | `/guidance/yoga-expert` | Yoga & Wellness Guidance \| CureSoulLife | Yoga & Wellness Guidance landing. Free Initial Guidance is Coming Soon. No expert profiles or prices are published. | `https://curesoullife.org/guidance/yoga-expert` | Yoga & Wellness Guidance | `#enquiry-form` → `/api/enquiry` | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `guided-practices/index.html` | `/guided-practices` | Guided Practices \| CureSoulLife | CureSoulLife is developing an audio-first guided-practice library for rest, grounding and clarity. Individual recordings are published only after the audio file is verified. | `https://curesoullife.org/guided-practices` | Guided Practices | `#enquiry-form` → `/api/enquiry` | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `meditation/index.html` | `/meditation` | Meditation \| CureSoulLife | Public Meditation topic page. Guided Practices remain audio-first and unpublished until files are verified. | `https://curesoullife.org/meditation` | Meditation | `#enquiry-form` → `/api/enquiry` | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `membership/daily/index.html` | `/membership/daily` | Daily Membership \| CureSoulLife | Daily Membership is Coming Soon. No membership price or paid tier is published. Community pages describe participation principles. | `https://curesoullife.org/membership/daily` | Daily Membership | `#enquiry-form` → `/api/enquiry` | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `mentorship/index.html` | `/mentorship` | Personal Mentorship with Sarvesh Mishra \| CureSoulLife | Public landing for personal mentorship with Sarvesh Mishra. Enrolment is Coming Soon. Reading this page does not create a booking. | `https://curesoullife.org/mentorship` | Personal Mentorship with Sarvesh Mishra | `#enquiry-form` → `/api/enquiry` | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `personal-guidance/index.html` | `/personal-guidance` | Personal Guidance \| CureSoulLife | Personal Guidance at CureSoulLife is a reflective conversation about relationships, decisions and personal patterns. It is not a replacement for licensed mental health care. | `https://curesoullife.org/personal-guidance` | Understand Your Patterns. Find Your Direction. | `#enquiry-form` → `/api/enquiry` | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `programs/index.html` | `/programs` | Programs \| CureSoulLife | Three developed CureSoulLife programs. Registration is closed. A closed registration does not record a past gathering. | `https://curesoullife.org/programs` | Programs | `#enquiry-form` → `/api/enquiry` | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `programs/inner-balance-transformation/index.html` | `/programs/inner-balance-transformation` | Inner Balance & Transformation \| CureSoulLife | Inner Balance & Transformation is a developed nine-day online program for sustained reflection, inner balance and behavioural awareness. Registration is closed. | `https://curesoullife.org/programs/inner-balance-transformation` | INNER BALANCE & TRANSFORMATION | — | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `programs/life-reset-7/index.html` | `/programs/life-reset-7` | Life Reset 7 \| CureSoulLife | Life Reset 7 is a developed seven-day online guided experience across brain, body, relationships, wealth and energy. Registration is closed. | `https://curesoullife.org/programs/life-reset-7` | Life Reset 7 | — | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `programs/life-reset-check-in/index.html` | `/programs/life-reset-check-in` | Life Reset Check-in \| CureSoulLife | Public landing for the free Life Reset Check-in self-reflection tool. The interactive experience is Coming Soon and is not a medical diagnostic assessment. | `https://curesoullife.org/programs/life-reset-check-in` | Life Reset Check-in | `#enquiry-form` → `/api/enquiry` | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `programs/life-reset-one-day/index.html` | `/programs/life-reset-one-day` | LIFE RESET — A Day to Pause, Reconnect & Restart \| CureSoulLife | A developed one-day in-person Life Reset retreat for pause, guided experience, reflection and integration. Registration is closed. | `https://curesoullife.org/programs/life-reset-one-day` | LIFE RESET — A Day to Pause, Reconnect & Restart | — | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `yoga-ayurveda/index.html` | `/yoga-ayurveda` | Yoga & Ayurveda Guidance \| CureSoulLife | Public landing for Yoga and Ayurveda guidance pathways. Expert sessions are Coming Soon. Login requirements are explained on this page. | `https://curesoullife.org/yoga-ayurveda` | Yoga & Ayurveda Guidance | `#enquiry-form` → `/api/enquiry` | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `yoga/index.html` | `/yoga` | Yoga \| CureSoulLife | Public Yoga topic page at CureSoulLife. Dedicated courses and expert sessions are Coming Soon. No class schedule or price is published. | `https://curesoullife.org/yoga` | Yoga | `#enquiry-form` → `/api/enquiry` | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |

### Community, about, contact, accounts

| File path | URL | Title | Meta description | Canonical | H1 | Forms | Scripts |
|---|---|---|---|---|---|---|---|
| `about/founder/index.html` | `/about/founder` | Sarvesh Mishra — Media, IP & Wellness Entrepreneur \| CureSoulLife | Sarvesh Mishra is an Indian media entrepreneur, former television journalist, Founder of CureSoulLife, and creator of the Human Operating System™. | `https://curesoullife.org/about/founder` | Sarvesh Mishra | — | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `about/index.html` | `/about` | About CureSoulLife \| Our Mission, Vision & Philosophy | Discover why CureSoulLife exists, the philosophy and values guiding its work, and its vision for a world where human transformation becomes part of lifelong learning. | `https://curesoullife.org/about` | A deeper understanding of being human can change the way we live. | — | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `community/global-network/index.html` | `/community/global-network` | CureSoulLife Global Network \| Collaboration & Shared Learning | Explore CureSoulLife's vision for a global network connecting people, educators, researchers and organisations through human transformation and responsible collaboration. | `https://curesoullife.org/community/global-network` | A shared human purpose can travel across borders. | — | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `community/index.html` | `/community` | CureSoulLife Community \| Learning, Practice & Contribution | Discover CureSoulLife's community philosophy and explore ways to learn, participate, collaborate and contribute to human transformation. | `https://curesoullife.org/community` | Transformation is personal. Learning and contribution can be shared. | — | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `contact/index.html` | `/contact` | Contact CureSoulLife \| General & Collaboration Enquiries | Send an enquiry to curesoullife@gmail.com, or write to that mailbox directly. The privacy page remains an unapproved draft. | `https://curesoullife.org/contact` | Start a conversation. Explore a possibility. | `#enquiry-form` → `/api/enquiry` | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `help/index.html` | `/help` | Help & Support \| CureSoulLife | Help and support for CureSoulLife. A dedicated help centre is Coming Soon. Enquiries use the existing FormSubmit delivery method. | `https://curesoullife.org/help` | Help & Support | `#enquiry-form` → `/api/enquiry` | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `login/index.html` | `/login` | Login \| CureSoulLife | Member login for CureSoulLife is coming soon. There is no fake sign-in form. Send an enquiry if you want to be notified. | `https://curesoullife.org/login` | Login | — | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `my-account/index.html` | `/my-account` | My Account \| CureSoulLife | Member account access is coming soon. Login and registration are not available yet. | `https://curesoullife.org/my-account` | My Account | — | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `register/index.html` | `/register` | Join Free \| CureSoulLife | Free registration for CureSoulLife is coming soon. There is no fake registration form. Send an enquiry if you want to be notified. | `https://curesoullife.org/register` | Join Free | — | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |

### Blog

| File path | URL | Title | Meta description | Canonical | H1 | Forms | Scripts |
|---|---|---|---|---|---|---|---|
| `blog/how-silence-can-help-you-understand-yourself-better/index.html` | `/blog/how-silence-can-help-you-understand-yourself-better` | How Silence Can Help You Understand Yourself Better: The Power of Inner Awareness \| CureSoulLife | Silence gives us an opportunity to observe our thoughts, recognise our emotions and develop a deeper understanding of who we are. | `https://curesoullife.org/blog/how-silence-can-help-you-understand-yourself-better` | How Silence Can Help You Understand Yourself Better: The Power of Inner Awareness | — | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `blog/how-to-build-a-healthy-daily-routine/index.html` | `/blog/how-to-build-a-healthy-daily-routine` | How to Build a Healthy Daily Routine: 10 Simple Habits for a Better Life \| CureSoulLife | Building a healthy daily routine is about creating a lifestyle that supports your physical health, mental well-being, productivity and personal growth. | `https://curesoullife.org/blog/how-to-build-a-healthy-daily-routine` | How to Build a Healthy Daily Routine: 10 Simple Habits for a Better Life | — | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `blog/how-to-build-an-unbreakable-mindset/index.html` | `/blog/how-to-build-an-unbreakable-mindset` | How to Build an Unbreakable Mindset When Life Doesn't Go as Planned \| CureSoulLife | If you want a strong mindset in tough times, this breakdown covers the ideas worth keeping. | `https://curesoullife.org/blog/how-to-build-an-unbreakable-mindset` | How to Build an Unbreakable Mindset When Life Doesn't Go as Planned | — | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `blog/how-to-let-go-of-the-past-and-move-forward/index.html` | `/blog/how-to-let-go-of-the-past-and-move-forward` | How to Let Go of the Past and Move Forward in Life: 10 Practical Ways \| CureSoulLife | Letting go of the past does not mean forgetting what happened. It means learning to live without allowing yesterday's experiences to control today's happiness and tomorrow's possibilities. | `https://curesoullife.org/blog/how-to-let-go-of-the-past-and-move-forward` | How to Let Go of the Past and Move Forward in Life: 10 Practical Ways | — | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `blog/how-to-practice-gratitude-every-day/index.html` | `/blog/how-to-practice-gratitude-every-day` | How to Practice Gratitude Every Day: 10 Simple Habits for a Happier and More Meaningful Life \| CureSoulLife | Gratitude is the ability to recognise, appreciate and acknowledge the positive aspects of life without ignoring its difficulties. | `https://curesoullife.org/blog/how-to-practice-gratitude-every-day` | How to Practice Gratitude Every Day: 10 Simple Habits for a Happier and More Meaningful Life | — | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `blog/how-to-stop-overthinking-and-find-mental-peace/index.html` | `/blog/how-to-stop-overthinking-and-find-mental-peace` | How to Stop Overthinking and Find Mental Peace: 10 Effective Ways to Calm Your Mind \| CureSoulLife | Learning how to stop overthinking is not about making your mind completely empty. It is about developing awareness, managing your reactions and directing your attention towards what truly matters. | `https://curesoullife.org/blog/how-to-stop-overthinking-and-find-mental-peace` | How to Stop Overthinking and Find Mental Peace: 10 Effective Ways to Calm Your Mind | — | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `blog/how-to-understand-yourself-better/index.html` | `/blog/how-to-understand-yourself-better` | How to Understand Yourself Better: A Practical Guide to Self-Awareness \| CureSoulLife | Learning how to understand yourself better is an important step toward building healthier relationships, making confident decisions, managing your emotions, and experiencing personal growth. | `https://curesoullife.org/blog/how-to-understand-yourself-better` | How to Understand Yourself Better: A Practical Guide to Self-Awareness | — | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `blog/human-transformation-journey-of-self-discovery/index.html` | `/blog/human-transformation-journey-of-self-discovery` | Human Transformation: A Journey Towards Your True Self \| CureSoulLife | Discover the meaning of human transformation and how self-awareness, emotional healing, mindfulness, and conscious living can help you create a more meaningful life. | `https://curesoullife.org/blog/human-transformation-journey-of-self-discovery` | Human Transformation: The Journey of Becoming Your True Self | — | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `blog/index.html` | `/blog` | Blog \| CureSoulLife | The CureSoulLife blog is a place for written explorations of human life, learning, and the questions the institution studies. | `https://curesoullife.org/blog` | The CureSoulLife blog | — | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `blog/mind-body-connection-explained/index.html` | `/blog/mind-body-connection-explained` | Mind-Body Connection Explained: How Your Mind Affects Your Physical Health \| CureSoulLife | Our minds and bodies are not separate systems working independently. They constantly communicate through the nervous system, hormones, immune responses and other biological processes. | `https://curesoullife.org/blog/mind-body-connection-explained` | Mind-Body Connection Explained: How Your Mind Affects Your Physical Health | — | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `blog/understanding-conscious-living/index.html` | `/blog/understanding-conscious-living` | Understanding Conscious Living: Meaning, Benefits and How to Practise It in Everyday Life \| CureSoulLife | Conscious living is about becoming more aware of your thoughts, emotions, decisions, habits and surroundings, and choosing to live intentionally rather than on autopilot. | `https://curesoullife.org/blog/understanding-conscious-living` | Understanding Conscious Living: Meaning, Benefits and How to Practise It in Everyday Life | — | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |
| `blog/what-is-spiritual-wellness/index.html` | `/blog/what-is-spiritual-wellness` | What Is Spiritual Wellness? Meaning, Benefits and 10 Ways to Improve Your Spiritual Well-Being \| CureSoulLife | Spiritual wellness is about developing a deeper understanding of yourself, identifying what gives your life meaning and building a connection with your personal values and beliefs. | `https://curesoullife.org/blog/what-is-spiritual-wellness` | What Is Spiritual Wellness? Meaning, Benefits and 10 Ways to Improve Your Spiritual Well-Being | — | GTM-WL45HBQ3; inline dataLayer; `../../js/main.js` |

### Legal drafts

| File path | URL | Title | Meta description | Canonical | H1 | Forms | Scripts |
|---|---|---|---|---|---|---|---|
| `privacy-policy/index.html` | `/privacy-policy` | Draft Privacy Policy \| CureSoulLife | Draft Privacy Policy for the CureSoulLife website, pending owner and legal approval. It is not an approved policy. A submitted enquiry is delivered by FormSubmit to curesoullife@gmail.com. | `https://curesoullife.org/privacy-policy` | Draft Privacy Policy | — | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `refund-cancellation/index.html` | `/refund-cancellation` | Draft Refund & Cancellation \| CureSoulLife | Draft Refund & Cancellation placeholder pending owner and legal approval. It is not an approved policy and does not publish fees or registration details. | `https://curesoullife.org/refund-cancellation` | Draft Refund & Cancellation | `#enquiry-form` → `/api/enquiry` | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `terms-of-use/index.html` | `/terms-of-use` | Draft Terms of Use \| CureSoulLife | Draft Terms of Use for the CureSoulLife website, pending owner and legal approval. It is not an approved agreement. | `https://curesoullife.org/terms-of-use` | Draft Terms of Use | — | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |
| `wellness-disclaimer/index.html` | `/wellness-disclaimer` | Draft Wellness Disclaimer \| CureSoulLife | Draft Wellness Disclaimer for CureSoulLife educational material, pending owner and legal approval. It is not medical advice and not an approved disclaimer. | `https://curesoullife.org/wellness-disclaimer` | Draft Wellness Disclaimer | — | GTM-WL45HBQ3; inline dataLayer; `../js/main.js` |

## Related non-page assets

| Path | Role |
|---|---|
| `api/enquiry.js` | Serverless POST handler for enquiry forms |
| `js/main.js` | Nav, enquiry submit, knowledge search, privacy-safe GA4 click/submit labels |
| `css/styles.css` | Design system |
| `sitemap.xml` / `robots.txt` | Generated from the public pages array |
| `app/` | Member PWA shell (Coming Soon UI); excluded from indexing |
