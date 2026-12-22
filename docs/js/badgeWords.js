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
ablaze able abundant acorn acoustic adorable adrift affable afloat agate ageless agile aglow
aground ahead airborne airtight airy alert alike almond aloft alpine amiable ample amusing
ancient annual antique antlered apricot apt aqua aquatic arctic aromatic artful ashore asleep
aspen astute atomic auburn audible autumnal awake awesome azure baked balanced ballroom bamboo
banded baroque bashful basic beaded beaming bedside beige beloved bendy benign billowing birch
birdlike birdsong blinking blissful blithe blooming blue bluebell boating bobbing bold bonny
bookish bookshop booted boulder bouncing boundless bountiful boxed bracing braided brambly
branching brass brave brazen breezy brewing brief bright brimming brisk bristly broad bronzed
brook brookside brotherly brushed bubbling bubbly buckled buffed bumpy bundled buoyant burgundy
bustling buttery buttoned buzzing calm camping candid candlelit canny canvas canyon capable caped
caramel carefree careful carmine carpeted carved cascading cashew casual cedar central ceramic
cerise certain chalky chanting charcoal chatty checkered cheerful chestnut chevron chic chief
chilly chiming chipper chirpy chiseled chive choice chromatic chugging cinnamon circular citrus
city clanging classic clear clever clicking climbing cloaked clockwork closing clove coastal
cocoa colorful colossal combed comet comfy comical common compact complete composed concrete
constant copious copper coral corded cordial corky cosmic cosy cotton country crackling cradled
craggy creamy creek crimson crinkled crinkly crisp crocheted crosstown crowned crunchy crystal
cubic cuddly curious curling curly curtained cushioned custom cyan cycling dainty dancing dappled
daring dashing dated dauntless dawning daylong dazzling dear debonair decisive decked decorated
deep deepwater defined delicate delighted deluxe denim detailed devoted dewdrop dewlit dewy
diagonal diamond digging digital diligent dipping distant diverse diving domed domestic dotted
downbeat downhill downtown downy dozing drafty dramatic draped drawn dreaming dreamland drifting
drizzly droll drumbeat drumming durable dutiful eager early earnest earthy eastbound ebony
ebullient echoing eclectic edged edible educated effective elastic elated elder electric elegant
elevated elfin embossed emerald enamel enchanted endless energetic entire epic equal etched
eternal even evergreen everyday exact excellent exploring extra exuberant fabulous faceted faint
faithful famous fanciful fancy faraway farming farmyard favored feathered feathery feisty felted
fennel fiddling finned first firstrate fitful fivefold fixed fizzing flagged flapping flaring
flawless flax fleecy fleet flinty floating floral flourish flowery fluent fluffy fluted flying
focused fogbound foggy foldable fragrant framed free freezing frequent fresh friendly frilled
frozen frugal fuchsia fullsize funny furled furry future fuzzy gabled galactic galloping galore
gardened garnet garnished gathered gazing generous genial gentle genuine giant giddy gifted
giggling giggly gilded gingery glacial glad gladsome glass gleaming glinting glittery global
glorious glossy gloved goldish golfing good gorgeous graced gracious gradual granted granular
graphite grassy grateful great greenish grey gridded gripping grounded grown guiding gurgling
halfway handheld handknit handmade handsome handwoven happy harbor harmonic harvest hasty hatted
haunting hazel hazelnut hazy headlong heaped heartfelt hearty heirloom hexagonal hickory high
highland hiking hillside holiday hollow homebound homelike homemade homespun homestead hometown
homeward honest hooting hopeful hourly hovering huggable humble humming hushed icebound iced
iconic ideal idyllic imagined immense indigo ingenious inland inner inspired intact intricate
inventive ivory jade jagged jangling jasper jazzy jeweled joined jolly jovial joyful joyous
jubilant jumbled jumping jungle just keen keepsake keyed khaki kind kinetic kingly kneading
knitting knocking knotted known labeled laced lagoon lakeside lamplit landward lavender layered
leafless leeward legendary leisurely lemony lettered lifelike lifelong lifesize light lightning
likable likely lilac lilting lime linen little loamy lofty long longtime looped lotus lounging
lovable lovely low loyal lucid lucky lunar madcap magenta magic magnetic main manifold maple
mapped marbled marching marked maroon marshy marvelous matchless mauve meadowy medley melodic
melting merrier merry meteor midair middle midnight midtown midway mighty milky milled mini minty
mirrored mixing mobile modern modest monsoon monthly moonbeam moonlike moonlit moorland morning
mosaic mossy mountain moving muffled mulberry muraled murmuring musical mustard mutual mystical
mythic narrow natty natural nautical navy nearby neat nebula nesting new newfound nickel nifty
nightlong nightly nimble normal novel nutmeg oaken ocean oceanic ochre octagonal olive onshore
onyx open orange orbiting orchid organic outback outdoor oval overland overnight pacific pacing
packed padded paddling painted paired paisley paper paprika parched parted pastel patchwork
pattering patterned peaceable peaceful peachy pealing pebbled pebbly pecan peerless penned
perching perfumed pewter picnic pillowy piney pinkish pinstripe pitched placid plaited planet
planetary planting platinum playful pleasant pleated plentiful plotted plum plush pocket poetic
poised polished polite polkadot poolside poplar powerful prairie prancing pretty priceless prompt
proper puffing pumice pumpkin purple purring quartz quavering quayside quick quiet quilted quirky
radiant radiating rafting rainbow raining rainswept rainwater raking rambling ranging rapid rare
rational ready real rearing recent reeded relaxed reliable rested retro revolving rewarding
rhyming ribboned ridged ripening rippled rising river riverside roadside roaming robust roiling
rolled roofed roselit rounding ruby rugged running rural rushing russet rustic saffron sage
salmon saltwater sandy sapphire savory savvy scalloped scarlet scenic scented scholarly seaborne
seabound seamless seaside seasonal seaward secret sepia sequined serene setting sewing shimmery
shingled shiny shipshape showery shuttered sidelong sienna silent silken silver simple singing
singsong sizzling skating sketching skillful skipping skyborne skybound skyward sleepless slick
sliding small smiling smoky smooth snowbound snowdrop snowfall snowlit snowy snug soaring
sociable soft solar sonic soothing soulful sound spacious sparkling sparse spatial speckled
speedy spiced spiffing spiky spiral splashing splendid spongy spotless springy sprouting spruce
spry square squeaking stable stainless stamped starlit steady steel stellar sterling still
stitched stone storied stormy striped strolling strong strumming studded sturdy stylish suburban
summery sunbaked sundried sunflower sunkissed sunlike sunlit sunrise super sure surfing swaying
sweet swell swift swishing swooshing sylvan tabby tangerine tangled tangy tapping tartan tasseled
taupe tawny teahouse tender tenfold thatched thawing thistle thorny thrifty thunder tidal tinted
tipped tireless toasty tolling tonal topaz topnotch torchlit towering trailing tranquil travelled
treelike trekking trickling trim tropical true trusty truthful tulip tumbling tunable tundra
turquoise turreted tweed twining twinkling twirling twisty twofold typical umber underfoot unique
uphill upland upstairs uptown upward urbane valley vanilla vaulted verbal vermilion village
vintage violet viridian visible vivid vocal volcanic wakeful walnut warm washable watchful watery
wayside wearable weaving weekend weeklong welcome westbound whimsical whirling whispery whistling
whizzing whole whorled willow windblown windborne windless windswept windward winged winking
wintry wise wistful witty wobbly wondrous wooded woodland woolen wordless woven writing yearlong
young zestful zigzag zingy zippy zooming
`.trim().split(/\s+/);

const BADGE_NOUNS = `
abacus accordion acre acrobat agave airplane airport airship albatross alcove alder alligator
almanac aloe alpaca amber amulet anchor anchovy anemone anteater antelope anthem anthill anvil
apple apron aquarium arbor arcade arch archway arena armadillo armchair artichoke ash asparagus
aster atlas atoll atrium attic aurora author avenue avocado awning axle axolotl azalea backpack
backyard badger badminton bag bagel bagpipe bakery baklava balcony ballad balloon bandana bangle
banjo banner banquet barber barge barn barnacle barometer barracuda barrel barrow basalt baseball
basil basket bassinet bassoon bathrobe bathtub battery bayou bazaar bean bee beehive beeswax
beetle begonia bell beret berry bicycle billboard binocular birdbath birdcage birdhouse birdseed
biscuit bison bistro blackbird blanket blazer blender blimp blizzard blossom blouse blueberry
bluff boathouse bobbin bobcat bobsled bonfire bongo bonnet bonsai bookcase bookend bookmark
bookshelf booth bottle boulevard bouquet boutique bowtie boxcar bracelet bracken brazier bread
breakfast brick brie briefcase brittle broccoli bronze brooch broom brownie bucket buckle
buckwheat budgie buffalo buggy bulb bumblebee bungalow bunkbed bunkhouse buoy burlap bus bushel
butler buttercup butterfly byway cabbage cabin cabinet caboose cactus caddie cafeteria calendar
calico camellia camera campfire campus canal canary candle canister canopy canteen cape caravan
caraway cardigan caribou carnival carousel carp carpenter carriage carrot cascade cashmere castle
catamaran catfish cauldron cavern celery cello centaur centipede cereal chairlift chalet
chameleon channel chapeau chapter chariot checkers cheddar cheese cheetah chickadee chime chimney
chipboard chipmunk chorus chowder cinder cinema circle circuit circus clapboard claret clarinet
classroom cleat cliff climber clog clubhouse coast cobble cobweb cocoon coin collar college colt
column comforter compass condor confetti cookbook cookie corduroy corkscrew cormorant cornbread
cornfield cornflake cornice cornmeal cosmos cottage couch cougar courier courtyard cove cowbell
cranberry cranny crate crayon creel crepe crescent crest cricket crocodile crocus croissant
croquet crossbeam crossing crossroad crosswalk cube cucumber cup cupboard cupcake currant custard
cyclone cylinder cymbal cypress daffodil damselfly dancer dandelion daybreak daydream decanter
decoy deli delta desk desktop detour diagram diner dipper dish dolphin dome domino donkey donut
doorbell doorframe doorknob doorstep doorway dormouse dowel downpour dragon dragonfly drawer
dresser driftwood driveway drum drumstick ducat dumbbell dune dustpan duvet earmuff earphone
earring easel eclair eclipse eel eggplant egret eider elephant elevator emu engine envelope
ermine estuary falafel falcon farmer farmhouse fedora fence ferret feta fig finch firefly
fireplace fjord flamingo flannel flask florist flounder flour foam football footpath footstool
forge fork fox foxglove foyer frame freeway fringe frisbee fudge galaxy gangway gardener garlic
gateway gazebo gear gearbox gelato gemstone geranium gerbil geyser giraffe glacier glen glimmer
gnocchi gnome golden goldfish gondola gong gopher gorse gouda granary granola grape grater grebe
greenery griddle griffin grocer grotto grouse grove guacamole guava guitar hairbrush halibut
hallway hamper hamster handbag hare harness hat hawk haystack headphone hearth hedgehog helix
hemlock heron herring hibiscus highway hilltop hinge hoopoe hopscotch horizon hornbill hornet
horseshoe houseboat hummus hyacinth ibex ibis iceberg icicle igloo iguana inkpot inkwell inlet
island isthmus ivy jaguar jasmine jay jeans jelly jellyfish jersey jetty jigsaw jingle journal
juggler junction juniper kangaroo kayak kazoo kestrel ketchup keyboard keystone kickball kilt
kimono kiosk kitchen kite kiwi knapsack knoll knot koala kraken kumquat ladder ladle ladybug lamp
lamppost lane lantern laptop lark lasagna latch laurel lava lawn leaf ledger leek legend lemonade
lens lentil leopard letterbox lettuce lever library lichen licorice lifeboat lily limpet lion
lizard llama loafer lobby lobster locket locust lodge lollipop loom lorry lullaby lunchbox lupin
lute lychee lynx macaroon macaw mackerel magnet magnolia magpie mailbox maize mallard mandolin
manor mansion mantel mantis maraca marble marigold marker marlin marmot marten marzipan matchbox
mattress megaphone melody meringue mermaid mesa milestone miller mime mistletoe mitten moccasin
mohair mongoose monitor moon moonstone mop moth mouse muesli mug museum mushroom muslin myrtle
napkin narwhal necklace necktie nectar nectarine netball nettle newt nightgown nightjar noodle
notebook notepad nougat nuthatch oar oasis oatmeal oboe obsidian octopus omelet onion orchard
orchestra oregano oriole osprey ostrich otter ottoman oven overcoat owl oyster paddock paella
page paintbox painting pajamas palace palette palm pancake panda pangolin panther pantry papaya
parakeet parka parlor parmesan parsnip partridge pasta pasture path pathway patio pavilion peak
pegasus pelican pencil pendant penguin peninsula peony pepperoni pergola persimmon pesto petal
petrel petunia pheasant phoenix phone piccolo pickle pier pierogi pillar pilot pinball pineapple
pinecone pintail pinwheel pipit piston pitcher pixie pizza platter platypus pliers plover plumber
poet polka pollen pompom poncho pond popcorn porch porcupine porpoise porridge porthole portrait
possum postbox postcard praline pretzel primrose printer prism ptarmigan pudding puddle puffin
pulley puma purse puzzle pyramid quay quill quince rabbit raccoon racket radio radish rafter rail
railway raincloud raincoat raindrop rainfall raisin rake ramen rapids raspberry ravine ravioli
redwood reef reindeer relish rhea rhino rhythm rice ridge ripple risotto riverbank road robin
roller rooftop root rose rosemary rotunda rowan rowboat rower rucksack rudder runway rustle rye
saddle saga sailboat sailor salsa sandal sandbox sandpiper sandwich sapling sardine satchel
saucepan saucer savanna scarf school schooner scone scooter scorpion scribe seahorse seashell
seashore sedge seedling seesaw sequoia sextant shark shawl shelf sherbet shilling shingle ship
shirt shoelace shore shortcake shovel shrimp sidewalk sieve signpost silo singer skater ski
skyway sled slide sloop sneaker snorkel snowball snowdrift snowman snowshoe soap sofa softball
songbird sorbet sorrel spanner sparkle sparrow speedboat sphere sphinx spider spinach spindle
spire spoon spoonbill sprite sprocket squash squid squirrel stadium stairway stairwell starfish
station statue steamboat steppe stingray stirrup stork stove stream street string strudel
sturgeon subway sugar suitcase summit sunbeam sunbird sundial sunroof surfboard surfer sushi
swamp swan sweater swing switch syrup tadpole tango taxi tea teacup teaspoon telescope tempura
tent terrace terrapin theater thermos thicket thimble thread thyme tiara tide tiger toaster
toboggan token tongs toolbox tortoise toucan track tractor train tram trapeze treehouse treetop
trellis tricycle tripod trombone trophy trousers trout trowel truffle trumpet trunk tuba tugboat
tumbler tunnel turmeric turnip turtle twig twine ukulele unicorn van vase veranda vest viaduct
villa vine vinegar vineyard violin visor volcano vole waffle wagon wagtail waistcoat walkway wall
wallaby wallet waltz warbler wardrobe wasp waterfall watermill wave weaver wharf wheat wheel
whirlpool whisk whistle wicket wigeon windmill window windsock wire wolf wombat woodpile wren
wrench yacht yak yeti yew yogurt yoyo yurt zebra zenith zinc zinnia zither zucchini
`.trim().split(/\s+/);
