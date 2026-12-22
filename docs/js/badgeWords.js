/**
 * The words a signed event's badge is made from, said as two pairs:
 * "Crimson Falcon, Quiet Harbor". Exactly 1,024 in each list, so each word is
 * ten bits.
 *
 * NEVER change, add, remove or reorder a word. A badge is a position in these
 * lists, so any edit gives an event already announced a different badge.
 * tests/badge-words.spec.js pins both lists.
 */

const BADGE_ADJECTIVES = `
able abundant acorn acoustic adorable adrift affable afloat agate ageless agile aglow aground ahead
airborne airtight airy alert alike almond aloft alpine amiable ample amusing ancient annual antique
antlered apricot apt aqua aquatic arctic aromatic artful ashore asleep aspen astute atomic auburn
audible autumnal awake awesome azure baked balanced ballroom bamboo banded baroque bashful basic
beaded beaming bedside beige beloved bendy benign billowing birch birdsong blinking blissful blithe
blooming blue bluebell boating bobbing bold bonny bookish bookshop booted boulder bouncing
boundless bountiful boxed bracing braided brambly branching brass brave brazen breezy brewing brief
bright brimming brisk bristly broad bronzed brook brookside brotherly brushed bubbling buckled
buffed bumpy bundled buoyant burgundy bustling buttery buttoned buzzing calm camping candid
candlelit canny canvas canyon capable caped caramel carefree carmine carpeted carved cascading
cashew casual cedar central ceramic certain chalky charcoal chatty checkered cheerful chestnut
chevron chic chief chilly chiming chipper chirpy chiseled chive choice chromatic chugging cinnamon
circular citrus city clanging classic clear clever clicking climbing cloaked clockwork closing
clove coastal cocoa colorful colossal combed comet comfy comical common compact complete composed
concrete constant copious copper coral corded cordial corky cosmic cosy cotton country crackling
cradled craggy creamy creek crimson crinkled crisp crocheted crosstown crowned crunchy crystal
cubic cuddly curious curling curly curtained cushioned custom cyan cycling dainty dancing dappled
daring dashing dated dauntless dawning daylong dazzling dear debonair decisive decked decorated
deep deepwater defined delicate delighted deluxe denim detailed devoted dewdrop dewy diagonal
diamond digging digital diligent dipping distant diverse diving domed domestic dotted downbeat
downhill downtown downy dozing drafty dramatic draped drawn dreaming drifting drizzly droll
drumbeat drumming ducky durable dutiful dynamic eager early earnest earthy eastbound echoing
eclectic edged edible educated effective elastic elated elder electric elegant elevated elfin
embossed emerald enamel enchanted endless energetic entire epic equal etched eternal even evergreen
everyday exact excellent exploring extra exuberant fabulous faceted faint faithful famous fanciful
fancy faraway farming farmyard favored fearless feathered feisty felted fennel festive fiddling
finned first firstrate fitful fivefold fixed fizzing flagged flapping flawless flax fleecy fleet
flexible flinty floating floral flourish flowery fluent fluffy fluted flying focused foggy foldable
folksy fragrant framed free freezing frequent fresh friendly frilled frosty frozen frugal fuchsia
fullsize funny furled furry future fuzzy gabled galactic gallant galloping galore gardened garnet
garnished gathered gazing generous genial gentle genuine giant giddy gifted giggling gilded gingery
glacial glad gladsome glass gleaming gleeful glinting glittery global glorious glossy gloved
goldish golfing good gorgeous graced gracious gradual granular graphite grassy grateful great
greenish grey gridded gripping grounded growing grown guiding gurgling halfway handheld handknit
handmade handsome handwoven happy harbor harmonic harvest hasty hatted haunting hazel hazelnut hazy
headlong heaped heartfelt heirloom helpful hexagonal hickory high highland hiking hillside holiday
hollow homebound homemade homespun hometown homeward honest hooting hopeful hourly hovering
huggable humble humming hushed icebound iced iconic ideal idyllic imagined immense indigo ingenious
inland inner inspired intact intricate inventive ivory jade jagged jangling jasper jaunty jazzy
jeweled joined jolly jovial joyful joyous jubilant jumbled jumping jungle just keen keepsake keyed
khaki kind kinetic kingly kneading knitting knocking knotted known labeled laced lagoon lakeside
lamplit landward lavender layered leafless leeward legendary leisurely lemony lettered lifelong
lifesize light lightning likable likely lilac lilting lime linen little loamy lofty long longtime
looped lotus lounging lovable lovely low loyal lucid lunar lyrical madcap magenta magic magnetic
mahogany main manifold maple mapped marbled maritime marked maroon marshy marvelous matchless mauve
meadowy medley mellow melodic melting merry meteor midair middle midnight midtown midway mighty
milky milled mindful mini mirrored misty mixing mobile modern modest monsoon monthly moonbeam
moonlit moorland morning mosaic mossy mountain mowing muffled mulberry muraled murmuring musical
mustard mutual mystical mythic narrow natty natural nautical navy nearby neat nebula nesting new
newfound nickel nifty nightlong nimble normal novel nutmeg oaken ocean ochre olive onshore onyx
open opulent orange orbiting orchid orderly organic outback outdoor oval overnight pacific pacing
packed padded paddling painted paired paisley paper paprika parched parted pastel patchwork
pattering peaceful peachy pealing pebbled pecan peerless penned perching perfumed perky pewter
picnic pillowy piney pinkish pinstripe piped pitched pivotal placid plaited planet planting
platinum playful pleasant pleated plentiful plotted plucky plum plush pocket poetic poised polished
polite polkadot poolside poplar powerful prairie prancing pretty priceless prompt proper puffing
pumice pumpkin punctual purple purring quaint quartz quavering quick quiet quilted quirky radiant
rafting rainbow raining rainswept rainwater raking rambling ranging rapid rare rational ready real
rearing recent reeded relaxed reliable resolute rested retro revolving rewarding rhyming rhythmic
ribboned ridged ripening rising river riverside roaming robust rocky roiling rolled roofed rounding
roving ruby rugged rumbly running rural rushing russet rustic saffron sage salmon saltwater sandy
sapphire satin savory savvy scalloped scarlet scenic scented scholarly seaborne seamless seaside
seasonal seaward secret sepia sequined serene setting sewing shimmery shingled shiny shipshape
showery shuttered sienna silent silken silver simple singing singsong sizzling skating sketching
skillful skipping skyborne skyward sleek sleepless slick sliding small smiling smoky smooth snazzy
snowbound snowdrop snowfall snowy snug soaring sociable soft solar sonic soothing soulful sound
spacious sparkling sparse spatial speckled speedy spiced spiffing spiky spiral splashing splendid
spongy spotless sprightly springy sprouting spruce spry square squeaking stable stainless stamped
starlit steady steel stellar sterling still stitched stone storied stormy striped strolling strong
strumming studded studious sturdy stylish suburban summery sunbaked sundried sunflower sunkissed
sunlit sunrise super sure surfing swaying sweet swell swift swishing swooshing sylvan symphonic
tabby tactful tangerine tangled tapping tartan tasseled taupe tawny teahouse tender tenfold
thatched thawing thistle thorny thrifty thunder tidal tinted tipped tireless toasty tolling tonal
topaz topnotch towering trailing tranquil travelled trekking trickling trim triple tropical true
trusty truthful tubular tulip tumbling tunable tundra tuneful turquoise turreted tweed twining
twinkling twirling twisty twofold typical ultra umber underfoot unhurried unique upbeat uphill
upland upstairs uptown upward urbane valley vanilla vaulted velvety verbal verdant vermilion
vibrant village vintage violet visible vivid vocal volcanic volunteer wakeful walnut warm washable
watchful watery wearable weaving weekend weeklong welcome westbound whimsical whirling whispery
whistling whizzing whole whorled willow windblown windless windswept windward winged wintry wise
wistful witty wobbly wondrous wooded woodland woolen wordless woven writing yearlong young youthful
zealous zestful zigzag zingy zippy zooming
`.trim().split(/\s+/);

const BADGE_NOUNS = `
abacus accordion acre acrobat agave airplane airport airship albatross alcove alder alligator
almanac aloe alpaca alphabet amber amulet anchor anemone anteater antelope anthem anthill anvil
apple apron aquarium arbor arcade arch archway arena armadillo armchair artichoke ash asparagus
aster astronaut atlas atoll atrium attic aurora author avenue avocado awning axle azalea backpack
backyard badger badminton bagel bagpipe bakery baklava balcony ballad ballerina balloon bandana
bangle banjo banquet barber barge barn barnacle barometer barracuda barrel barrow basalt baseball
basil basket bassinet bassoon bathrobe bathtub battery bay bayou bazaar bean bee beehive beeswax
beetle begonia bell beret berry bicycle billboard binocular birdbath birdcage birdhouse birdseed
biscuit bison bistro blackbird blanket blazer blender blizzard blossom blouse blueberry bluff
bobbin bobcat bobsled bonfire bongo bonnet bonsai bookcase bookend bookmark bookshelf boomerang
booth bottle boulevard bouquet boutique bowtie boxcar bracelet bracken brazier bread breakfast
brick brie briefcase brittle broccoli bronze brooch broom brownie bucket buckle buckwheat budgie
buffalo buggy bulb bumblebee bungalow bunkbed buoy burlap bus bushel butler buttercup byway cabbage
cabin cabinet cactus caddie cafeteria calendar calico camellia camera campus canal canary candle
canister canopy canteen cape caravan caraway cardigan caribou carnival carousel carp carpenter
carriage carrot cascade cashmere castle catamaran catapult catfish cauldron cavern celery cello
centaur cereal chairlift chalet chameleon channel chapel chapter chariot checkers cheddar cheese
cheetah chickadee chime chimney chipmunk chorus chowder chutney cinder cinema circle circus claret
clarinet classroom cleat cliff climber clog coast cobble cobweb coconut cocoon coin collar college
colt column comforter compass concert condor confetti cookbook cookie corduroy corkscrew cormorant
cornbread cornfield cornice cornmeal cosmos cottage couch cougar courier courtyard cove cowbell
coyote cranberry cranny crate crayon creamery crepe crescent crest cricket crocodile crocus
croissant croquet crossbeam crossing crumb crumble cube cucumber cup cupboard cupcake currant
curtain custard cyclone cylinder cymbal cypress daffodil daisy damselfly dancer dandelion daybreak
daydream decanter decoy deli delta desk desktop detour diagram diner dipper dish dock dolphin dome
domino donkey donut doorbell doorknob doorway dormouse dowel downpour dragon drawer dresser
driftwood driveway drum drumstick ducat duckling dumpling dune durian dustpan duvet earmuff earring
easel eclair eclipse eel eggplant egret eider elbow elephant elevator elk emu engine envelope
ermine escalator estuary falafel falcon farmer farmhouse fedora fence fern ferret festival feta
fiddle fig finch firefly fjord flamingo flannel flask florist flounder flour foam football footpath
forge fork fossil fountain fox foxglove foyer frame freeway fringe frisbee fudge furnace galaxy
gardener garlic gateway gazebo gear gearbox gelato gemstone geranium gerbil geyser giraffe glacier
glen glimmer glow gnocchi gnome golden gondola gong gopher gorse gouda granary granola grape grater
grebe greenery griddle griffin grocer grotto grouse grove guacamole guava guitar gymnasium
hairbrush halibut hallway hamper hamster handbag hare harness hawk haystack headphone hearth hedge
hedgehog helix hemlock heron herring hexagon hibiscus highway hilltop hinge hippo hoop hopscotch
horizon hornbill hornet horseshoe hostel houseboat hummus hyacinth hydrant ibex ibis iceberg icicle
igloo iguana inkpot inkwell inlet island isthmus ivy jaguar jam jasmine jeans jelly jersey jetty
jigsaw jingle journal juggler jukebox junction juniper kangaroo kayak kazoo kestrel ketchup
keyboard keystone kickball kimono kiosk kitchen kite kiwi knapsack knoll knot koala kraken ladder
ladle ladybug lamp lamppost lane lantern laptop lark lasagna latch laundry laurel lava lawn leaf
ledger leek legend lemonade lemur lens lentil leopard letterbox lettuce lever library lichen
licorice lifeboat lily limpet lion lizard llama loafer lobby lobster loch locket locust lodge
lollipop loom lorry lullaby lunchbox lupin lute lychee lynx macaroon macaw mackerel magnet magnolia
magpie mailbox maize mallard mammoth mandolin manor mansion mantel mantis maraca marble marigold
marker marlin marmot marten marzipan matchbox mattress melody melon meringue mermaid mesa milestone
miller mime mint miso mistletoe mitten moccasin mohair mongoose monitor monocle moon moonstone mop
motel moth mouse muesli mug museum mushroom muslin myrtle napkin narwhal necklace necktie nectar
nettle newt nightgown noodle notebook nougat nuthatch oasis oat oatmeal obelisk oboe obsidian
octopus omelet onion opal opera orbit orchard orchestra oregano oriole osprey ostrich otter ottoman
oven overcoat owl oyster paddock paella page painting pajamas palace palette palm pancake panda
pangolin panther pantry papaya parakeet parka parlor parmesan parsnip partridge pasta pasture path
pathway patio pavilion peacock peak pebble pegasus pelican pencil pendant penguin peninsula peony
pepperoni pergola persimmon pesto petal petunia pheasant phoenix phone piccolo pickle pier pierogi
pillar pilot pinball pineapple pinecone pintail pinwheel piston pitcher pixie pizza platter
platypus pliers plover plumber poet polenta polka pollen pompom poncho pond popcorn porch porcupine
porpoise porridge porthole portrait possum postbox postcard praline pretzel primrose printer prism
puck pudding puddle puffin pulley puma purse puzzle pyramid quay quill quince rabbit raccoon racket
radio radish rafter rail railway raincoat raindrop rainfall raisin rake ramen rapids raspberry
ravine redwood reef reindeer relish rhea rhino rhythm rice ridge rink ripple risotto riverbank road
robin roller rooftop root rose rosemary rotunda rowan rowboat rucksack rudder runway rustle rye
sable saddle saga sailboat sailor salsa sandal sandbox sandpiper sandwich sapling sardine satchel
saucepan saucer savanna scarf school scone scooter scorpion scribe seahorse seashell seedling
seesaw sequoia sextant shark shawl shelf sherbet shilling shingle ship shirt shoelace shore
shortcake shovel shrimp sidewalk sieve signpost silo singer skater ski skyway sled slide sloop
sneaker snorkel snowball snowman snowshoe soap sofa songbird sorbet sorrel spanner sparkle sparrow
sphere sphinx spider spinach spindle spire spoon spoonbill sprite sprocket squash squid squirrel
stadium stairway starfish starling station statue steamboat steppe stingray stirrup stork stove
stream street string strudel sturgeon subway sugar suitcase summit sunbeam sunbird sundial sunroof
surfboard surfer sushi swamp swan sweater swing switch syrup tablet tadpole tango taxi tea teacup
teaspoon telescope tempura tent terrace theater thermos thicket thimble thread thyme tiara tide
tiger toaster toboggan token tongs toolbox tortoise toucan track tractor train tram trapeze
treehouse trellis tripod trombone trophy trousers trout trowel truffle trumpet trunk tuba tugboat
tumbler tunnel turmeric turnip turtle twig twine ukulele unicorn van vase veranda viaduct villa
vine vinegar vineyard violin visor volcano vole waffle wagon wagtail waistcoat walkway wall wallaby
wallet waltz warbler wardrobe wasp waterfall wave weaver wharf wheat wheel whirlpool whisk whistle
wicket wigeon windmill window windsock wire wolf wombat wren wrench yacht yak yeti yew yogurt yoyo
yurt zebra zenith zinc zinnia zither zucchini
`.trim().split(/\s+/);
