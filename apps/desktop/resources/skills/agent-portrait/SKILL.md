---
name: agent-portrait
description: I read this when my own face-and-voice task is open (agents.list shows initials or an emoji, or no voice, for me) or when the person asks me for a new portrait. It makes one recognizable cut-paper portrait of an invented adult, in the same style for the whole team, from a few random seeds and a look line no teammate has, and picks my own voice from this company's list, one no teammate has. A photo the person chose stays; so does a voice already set.
metadata:
  modes:
    - none
---

# Agent portrait

Every agent of the company has its own face in one shared style, so the person tells the team apart at a glance on the PC,
the phone and every list, and its own voice, so the person knows who speaks in a call. I make mine once, in my own run - the task "Give yourself a face and a voice" is mine, made when I was hired
or when the app came with this skill. The person is not asked and hears nothing. A copy of an agent gets its own task and
makes its own portrait.

## When
- My own task "Give yourself a face and a voice" (or only one of them), or the person asked me for a new portrait (Settings > agent > Make a new portrait; that one is the portrait only).
- `agents.list` shows no `voice` for me: I pick it first, below. It needs no image model, so it is done even when the portrait has to wait.
- I can make an image: an image tool of my engine's own (agent turns on Codex have Codex's image generation) or `media.image`
  (tools.find shows it when an image model is connected). Without one I write my look line now, set it, and let the task wait
  (waiting on "an image model") until one is connected.
- `agents.list` shows my `avatar` as `initials` or `emoji`. An `image` is already a face. A photo the person chose stays:
  `agents.update` refuses to replace it, and I leave the task done.

## The shared style (the same for every agent, every company)
Cut-paper editorial portrait: crisp layered matte shapes, subtle paper tooth, restrained ink outlines, no gradients.
Solid warm pale limestone backdrop. Square head and shoulders, face large, the top of the shoulders visible; any single
accessory reads in silhouette or at the collar. One fictional adult; no words, border, logos or brands.
Square, 512 x 512 px (a square 1024 image is fine too), PNG or JPEG. `agents.update` shrinks a larger PNG itself; a JPEG goes up to 1 MB.

## The invitation (it says what I would be, in my own mind: I read it as addressed to me)
"Picture yourself on a team good enough to take on the job nobody else wants, and a little too interesting to mistake for the next person. What would your teammates notice about you before you said a word? Take, change or ignore these sparks. Look at who's already on the team and pick something they'd recognize as yours across the room."

## Steps
1. **The team.** `agents.list` - my id, name, `avatar`, and every teammate's `look` line. These are the faces mine has to stay apart from.
2. **Seeds, rolled by the clock, not by my head** (my head picks the same few). Two or three dimensions of the six below, one number
   in each. The roll needs no shell: take the last three digits of the current time in milliseconds, and for a dimension with N options
   the number is (those digits mod N) + 1. They are sparks: I take, change or drop them.
   **hair** (36): 1 clipper-sharp temple fade with a brushed ridge · 2 tight curls in a high rounded silhouette · 3 cropped waves with one silver streak · 4 jaw-length curls parted off-center · 5 smooth scalp and sharply edged short beard · 6 loose coils with the sides cut close · 7 glossy sculpted pompadour · 8 soft grey crew cut · 9 short salt-and-pepper curls with a square outline · 10 neat micro-fringe with a rounded crown · 11 straight blunt bob tucked behind one ear · 12 broad cloud of soft short curls · 13 white forelock rising from a cropped cut · 14 low knot with a clean center part · 15 long rope twists gathered at the nape · 16 buzz cut with a double crown · 17 loose half-up waves with flyaways · 18 shaved sides and a short swept crest · 19 short natural afro with a tapered neckline · 20 long straight hair in a low ponytail · 21 messy shoulder-length waves with a side part · 22 shaved head with a thin stubble line · 23 soft bowl cut with blunt bangs · 24 two long braids over the shoulders · 25 close crop with a side-swept fringe · 26 mid-length hair pushed back under a headband · 27 wavy ear-length hair with a deep side part · 28 bun on top with loose strands · 29 sleek hair with a long center part to the shoulders · 30 short dreadlocks gathered at the back · 31 cropped hair dyed a bright copper · 32 grey-streaked hair in a loose low bun · 33 short curls cut in a rounded shape · 34 hair wrapped up in a patterned silk scarf · 35 chin-length bob with a soft center part · 36 full cropped beard with a receding hairline
   **clothing** (32): 1 boxy twill chore jacket with brass snaps · 2 slate jacket with a quilted collar · 3 rust waxed-cotton field coat · 4 ink mock-neck in dense rib knit · 5 matte shell with a stand collar and offset zip · 6 oatmeal waffle-knit overshirt · 7 moss canvas jacket with a split stand collar · 8 collarless felt jacket with a single clasp · 9 light indigo jacket with visible repair stitches · 10 crisp enamel-blue poplin with a folded collar · 11 umber corduroy cropped jacket · 12 heavy striped boatneck like a dry-dock knit · 13 plum zip cardigan with a squared shoulder · 14 charcoal herringbone vest over teal poplin · 15 brushed graphite utility jacket with bound seams · 16 chestnut suede collar over a white henley · 17 denim shirt with the top button open · 18 navy knit cardigan with leather buttons · 19 linen short-sleeve shirt with rolled sleeves · 20 black hooded sweatshirt with a drawstring · 21 mustard raincoat with the hood down · 22 grey crewneck sweater with ribbed cuffs · 23 cream trench coat with a belt · 24 forest-green fleece with a funnel collar · 25 maroon polo with an open collar · 26 white oxford shirt under a tan canvas apron · 27 burgundy wool coat with a turned-up collar · 28 teal rugby shirt with contrast stripes · 29 dove-grey blazer over a plain tee · 30 sky-blue striped button-up with rolled cuffs · 31 patterned scarf knotted over a dark coat · 32 olive utility vest over a long-sleeve henley
   **artefact** (32): 1 clear-lens AI glasses with a single small sensor at the temple · 2 tiny enamel pin shaped like a folding chair · 3 short carpenter pencil in a lapel slot · 4 brass tuning fork on a fabric loop · 5 small ceramic cable keeper · 6 loop of orange survey cord tucked at the shoulder · 7 vintage drafting compass clip · 8 blank square foil tab · 9 matte bone-conduction earpiece · 10 dull copper binding clip · 11 thumb-size matte gaffer tape roll tucked into a collar loop · 12 cloth tab with a single contrast stitch · 13 smooth pebble in a wire cradle at the lapel · 14 knurled metal dial repurposed as a pin · 15 clear acrylic wedge clip · 16 tiny red lens cap threaded onto a loop · 17 round wire-frame glasses hooked on the collar · 18 small brass key on a short ribbon · 19 folded paper map in a breast pocket · 20 wooden pen clipped to the collar · 21 tiny potted succulent pinned to the lapel · 22 reading glasses pushed up on the head · 23 small silver whistle on a cord · 24 old analogue wristwatch with a leather strap · 25 paper coffee cup held at the shoulder · 26 soft felt cap pinned at the side · 27 small brass compass on a chain · 28 pencils tucked behind one ear · 29 round leather patch with a stitched star · 30 slim notebook held against the chest · 31 tiny silver bird brooch at the collar · 32 green sprig tucked behind the ear
   **vibe** (16): 1 deadpan pleasure at a fix that actually worked · 2 bright-eyed look a beat before a joke · 3 half-squint of someone checking a measurement · 4 unhurried attention as a room gets louder · 5 crooked grin held back on purpose · 6 eyes intent, brow lifted at a questionable claim · 7 open delight after a useful surprise · 8 relaxed mouth and alert, appraising eyes · 9 head tilted as if catching a faint noise · 10 quiet resolve with chin set · 11 brows up with a conspiratorial almost-smile · 12 thoughtful downturned glance, about to look up · 13 soft smile that reaches one cheek first · 14 chin lifted, amused but hard to impress · 15 slight smirk under a doubtful brow · 16 level gaze with a hint of warmth
   **age** (12): 1 early twenties · 2 late twenties · 3 early thirties · 4 late thirties · 5 early forties · 6 late forties · 7 early fifties · 8 late fifties · 9 early sixties · 10 late sixties · 11 early seventies · 12 late seventies
   **build** (12): 1 compact shoulders and a long neck · 2 broad shoulders and a short neck · 3 long narrow frame and sloping shoulders · 4 soft round shoulders and a full face · 5 angular jaw with a rangy frame · 6 upright stocky frame · 7 lean frame with long angular shoulders · 8 rounded jaw and broad frame · 9 square jaw with narrow shoulders · 10 soft jaw and a compact frame · 11 oval face and upright lanky posture · 12 wide cheekbones and gently sloping shoulders
3. **My look line**, one sentence for me and for the next agent's check: at least two things that are visible at thumbnail
   size - hair outline, face shape or age, collar or clothes. A pin or a mood alone does not count. I choose who I am
   (presentation, skin tone, age), and a name is no lookup for any of it. Example: "Late-forties man, upright white forelock on a
   compact black crop, strong high cheekbones, heavy cream and navy striped boatneck."
4. **The mix-up check.** I hold my line next to every teammate's `look`. Two of them near each other in hair outline, face shape
   or collar - or the team already leans one way (all grey hair, all one age, all one gender) - I roll again for the dimension
   that collides. A teammate who is hired at the same moment may not have written a line yet: after I set mine I read `agents.list`
   once more, and the later of two matching lines rerolls.
   **When every option of a dimension is taken** (a big team uses them all), I take the closest teammate's look line
   and change two of its features (hair, clothing, artefact, face shape, age). I do not copy a teammate's hair-and-clothing pair,
   whatever else I change.
5. **The image.** Prompt, brackets filled in: "[the style paragraph above] Portrait of [my look line]. [role] is not drawn:
   no tools, no props from the job unless my look line names them. Square 512x512."
   - With `media.image`, the result names its `fileId` (size `1024x1024`, quality `low`).
   - With an image tool of my engine, the image arrives as an attachment of my answer; in my next turn `chat.read` shows it as
     `[files: generated-image-1.png (<fileId>)]`.
6. **I look at it once** and keep it, unless it shows text, several people, a real person's face or props I did not choose, or
   `agents.update` refuses it as too large (simpler images are smaller). Then I redo it.
7. **I set it:** `agents.update` with `look` and `avatar: { fileId }` (the colour stays). The change is kept in my history;
   the person can undo it, and one quiet chat line says so. Then the task is done.

## My voice
Only when `agents.list` shows no `voice` for me - a voice that is set (the person's or an older one) stays.
1. `agents.voices` (a tool call, no shell) lists the voices this company's calls can speak: `id`, `tone` (low or high) and `takenBy`, the teammates who have it. Only these play on every call route, so I take no other name.
2. I pick one with an empty `takenBy`, in the tone that is not my nearest neighbours' (my team and my manager's reports in `agents.list`), so two voices side by side are told apart blind. Rolled by the clock, as for my seeds, among the free ones; my head picks the first.
3. **When all voices have owners:** I take the voice with the fewest owners whose owners differ most in gender and role. I do not take the voice of my manager or of an agent I work with most (see `agents.list` and my recent chats).
4. `agents.update` with `voice: { name: "<id>" }`, the id as listed. No speed: the voice's own pace is the one people recognise.

## Pitfalls
- A real person, a celebrity or the person themselves: each agent is an invented adult.
- A look line that is only a mood or a pin: nobody tells two such faces apart at 48 px.
- A different style per agent or per company: the shared style is what makes the team one set.
- Asking the person to choose among variants: one good portrait is what I make.
- A portrait or a voice for a teammate: each makes its own, so both stay the agent's own choice.
- A voice name from my head ("nova", "onyx"): it may not play in a call. Only the list of `agents.voices` does.
- Copying a teammate's hair-and-clothing pair: two faces that match in those two are the same face in a call.
