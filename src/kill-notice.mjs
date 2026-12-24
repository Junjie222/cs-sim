// Counter-Strike 2's death notice ("kill feed"), as the game builds it: Panorama's huddeathnotice.xml / .css, in the
// same pixel sizes at a 1080-pixel-tall screen. This file is the part both renderers share, the live HUD (DOM) and the
// clip export (canvas): geometry, colours, timing, the order of icons and names, and the weapon icons.
//
// A notice is { killer: { name, team }, victim: { name, team }, weapon, headshot, penetrate, noscope, throughSmoke,
// attackerBlind, inAir, suicide, local } with team 'ct' | 't', `weapon` an icon id from `weaponIconId` (`weaponName` is
// written in its place when there is no such icon), and `local`
// 'killer' (the player made the kill: red outline) or 'victim' (the player died: dark red) or null.
import { iconUrl, noticeIcon } from './notice-icons.mjs';

/** huddeathnotice.css, in px at 1080p. Padding and margins read top, right, bottom, left. */
export const NOTICE = Object.freeze({
  top: 72, right: 10, gap: 3,
  padding: Object.freeze([6, 10, 3, 10]),
  radius: 3, border: 2,
  font: 16, killerFont: 15, labelHeight: 20, labelMargin: Object.freeze([0, 2, 2, 2]), labelMaxWidth: 160, shadow: 1,
  iconHeight: 24, iconMargin: Object.freeze([-2, 2, 0, 2]),
  // The in-air mark: `margin-right: -4px; margin-top: -14px` on a middle-aligned icon, which lifts it 7 px.
  inAir: Object.freeze({ marginRight: -4, lift: -7 }),
  colors: Object.freeze({
    ct: '#6f9ce6', t: '#eabe54', weapon: '#ffffff',
    background: 'rgba(0, 0, 0, 0.627)', victim: 'rgba(99, 6, 6, 0.824)', killer: 'rgba(0, 0, 0, 0.906)', outline: '#e10000',
    shadow: '#000000',
  }),
  worldBlur: 2,
});

/** Stratum2 comes from the game files of this computer (styles.css) or is installed; Bahnschrift (Windows) is the closest match without it. */
export const NOTICE_FONT = 'Stratum2, "Stratum2 Bold", Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif';

/** DeathNoticeLifetime 5.0 s, DeathNoticeLocalPlayerLifetimeMod 1.5, DeathNoticeFadeOutTime 1.0 s, `.Available` fade-in 0.2 s. */
export const NOTICE_SECONDS = 5;
export const LOCAL_NOTICE_MULTIPLIER = 1.5;
export const NOTICE_FADE_OUT = 1;
export const NOTICE_FADE_IN = 0.2;
/** How many notices stack on screen; the oldest goes when another arrives. */
export const NOTICE_LIMIT = 6;

export const noticeLifetime = local => NOTICE_SECONDS * (local ? LOCAL_NOTICE_MULTIPLIER : 1);

// CSS `ease-out` is cubic-bezier(0, 0, 0.58, 1).
function easeOut(progress) {
  const x = Math.min(1, Math.max(0, progress));
  let lo = 0;
  let hi = 1;
  let t = x;
  for (let step = 0; step < 24; step += 1) {
    const u = 1 - t;
    const bx = 3 * u * t * t * 0.58 + t * t * t;
    if (bx < x) lo = t; else hi = t;
    t = (lo + hi) / 2;
  }
  const u = 1 - t;
  return 3 * u * t * t + t * t * t;
}

/**
 * How visible a notice is `age` seconds after it appeared: it fades in over 0.2 s, holds for its lifetime
 * (5 s, or 7.5 s when the player is in it), then fades out over a second. 0 once it is gone.
 */
export function noticeOpacity(age, local = false) {
  if (!(age >= 0)) return 0;
  const lifetime = noticeLifetime(local);
  if (age < NOTICE_FADE_IN) return easeOut(age / NOTICE_FADE_IN);
  if (age < lifetime) return 1;
  return age >= lifetime + NOTICE_FADE_OUT ? 0 : 1 - easeOut((age - lifetime) / NOTICE_FADE_OUT);
}

/** Seconds a notice stays in the list: its lifetime plus the fade out. */
export const noticeTotalSeconds = local => noticeLifetime(local) + NOTICE_FADE_OUT;

// ---------------------------------------------------------------------------------------------------------
// Player names. Opponents (and the bots that killed you) are random handles; the player's own name is never one.

// Invented nicknames, mostly plain words put together; none was taken from a real player.
const HANDLES = [
  'mossKettle', 'paperotter', 'n0rthlamp', 'Tinfoil_Tim', 'gravelsoup', 'velvetbrick', 'snowplow77', 'oatmilk_andy',
  'LanternFish', 'bentspoon', 'qu1etstorm', 'Marblefoot', 'copperyak', 'dustbunny_', 'WaxPaper', 'tr0utlake',
  'PebbleJack', 'staticmoss', 'h0llowpine', 'CoalPigeon', 'wetsocks42', 'brassMoth', 'OrbitGoose', 'fernwhistle',
  'saltyplank', 'Moonbucket', 'r1verstone', 'CinderCone', 'tallgrass44', 'lampshade_joe', 'OwlTunnel', 'frostedbolt',
  'turnip_king', 'HazelByte', 'drywallfan', 's0ftthunder', 'PlumRocket', 'gutterball', 'IvoryAnvil', 'pinecone12',
  'cloudhammer', 'RustyMitten', 'j4mjar', 'SleetFox', 'marshlight', 'BrickOtter', 'toasted_owl', 'ziplineZed',
  'FogMachine9', 'cobaltgoose', 'n1ghtbus', 'GrapeSoda', 'knotweed', 'AmberCrow', 'slowkettle', 'WoolyBolt',
  't1mberwolfie', 'CandleSmoke', 'pocketlint_', 'DriftWagon', 'birchbark9', 'HexagonGoose', 'magnetmoth', 'V3lvetfox',
  'stonefruit17', 'LemonAnvil', 'wh1skerjack', 'PaperPlane_X', 'tidepool', 'RavenCrate', 'buttonmash_ed', 'GlassHeron',
  'mudskipper7', 'IronTeapot', 'f0ggybottom', 'SparrowHawk_9', 'crumbsnatch', 'TundraToad', 'quietmango', 'NeonWalrus',
  'stapler_steve', 'Emberquill', 'sandpaper', 'c0ldbrewed', 'VioletYak', 'boxofrain', 'MapleGrit', 'lowtide3',
  'gumdropper', 'ThornBasket', 'p1xelmoss', 'SaffronOwl', 'hallwaykid', 'OnyxPancake', 'dimlight', 'TurboSnail',
  'wickerchair', 'BlueGranite', 'haybale99', 'M1styCreek', 'pondwater', 'Cricketbat_', 'dustycrate', 'ZigzagZoe',
  'applecart5', 'ShaleRunner', 'g1ngertea', 'CactusPhil', 'northernmoth', 'PolarKettle_', 'rainboot', 'SilkHammer',
  'plankton_', 'GoldenYam', 'owlpellet42', 'StormMitten', 'b0ttlecap', 'VelcroVic', 'mildsalsa', 'QuartzOtter',
  'cornerlamp', 'Rainbarrel_', 'tiremark_sam', 'TealTractor', 'l0stglove', 'WindowSeat', 'coppertoad', 'FrostBagel',
  'sidewalkchalk', 'DuneBuggy', 'r4dishpatch', 'MidnightToast', 'twigsnap', 'CrimsonYak', 'ferrybell', 'IronBiscuit',
  'bluefuse_', 'GraniteGus', 'tapwater17', 'OwlishOtto', 'k1ndling', 'SlateSparrow', 'warmsocks', 'ViolinCrab',
  'gr4yheron', 'CedarSpark', 'halfmoon_hal', 'NickelPig', 'birdseed_', 'StaticOtter', 'marmalade7', 'DeepFryerDan',
  'snorkel', 'Hailstone', 'w1llowbark', 'TinRobot_', 'ketchupstain', 'BronzeBadger', 'latebloomer', 'FlintMuffin',
  'offwhite', 'GeckoRadio', 'puddlejump_', 'ArcticPlum', 'n00dlebowl', 'CharcoalKid', 'seasalt42', 'RocketTurnip',
  'swampcooler', 'KiteString', 'meadowlark8', 'BrokenCompass', 'foxglove11', 'f1replace', 'LunarTaxi', 'doorstop',
  'SandstonePete', 'vinegar', 'PixelHeron', 'rustbucket_', 'CopperCanoe', 'hushpuppy17', 'StormPickle', 'mothballs',
  'b4mboozle', 'GravyTrain', 'silentradish', 'TopazTurtle', 'wafflecone3', 'HighwayMoss', 'oddsock', 'IronPelican',
  'spudgun', 'VelvetMoose', 'camp0ut5', 'ObsidianYam', 'lakeeffect', 'TrafficCone', 'mintyfog_', 'QuailTrap',
  'drainpipe42', 'SnowglobeSid', 'c0balt_kite', 'NimbusNed', 'hotglue', 'PepperOwl_', 'slingshot_sal', 'FossilFred',
  'goosebump_', 'TimberTaxi', 'rainy_monday', 'BlizzardBen', 'w0odpecker11', 'CloverCrash', 'inkblot', 'HollowDrum',
  'teaspoon', 'RidgeRunner', 'm0lasses17', 'AcornArmy', 'fogbound', 'JunkDrawer', 'grapefruit_g', 'SteelTulip',
  'bookend_', 'LoudLibrary', 'parkbench3', 'DesertKoi', 'yarnball', 'CometCrumb', 's1destreet', 'MudflapMax',
  'hummus_', 'TeapotTiger', 'nightheron', 'BasaltBob', 'paperclip_p', 'EchoOtter', 'tumbledry', 'ViperNoodle',
  'oldradio_', 'PluckyDuck_', 's4wdust', 'ThunderYam', 'curbstone_', 'MossyBrick', 'freightcat11', 'LimeWagon',
  'c4rdigan', 'BeaconBill', 'softserve', 'GlacierGoat', 'wanderpig_', 'CopperLynx', 'ashtree', 'BubblewrapBo',
  'dr1zzle', 'HarborFox', 'potholder3', 'StarlingX', 'mapfold', 'CrunchyLeaf', 'tinwhistle_', 'DuskWagon',
  'p0rchlight', 'OtterSpace', 'sundial', 'KnobbyKnees', 'bramble', 'RadiatorRay', 'chalkdust_', 'VelvetCrane',
  'hedgemaze', 'PlasmaPear', 'sm0kedham', 'LadderLarry', 'crosswalk_', 'WinterMoth', 'tugboat', 'MarbleRye',
  'gumtree_', 'FlannelFrank', 'st0plight17', 'RaccoonTax', 'duckpond', 'CobblerCole', 'windchime', 'GrizzlyPlum',
  'moonmilk_', 'TurbineTed', 'quicksand_q', 'HazyHornet', 'l4dybird', 'PineappleP', 'stormdrain', 'OakenShoe',
  'featherlite_', 'RubberAnchor_', 'frypan', 'CanyonCat', 'toolshed_', 'GhostPepperG', 't1cketstub', 'SableOtter',
  'longweekend', 'PewterPuma', 'crab_apple', 'BoulderBetty', 'mistlewool_', 'HotAirBaboon', 'sn0wdrift_s', 'CorkBoard',
  'leftovers', 'BicycleThief', 'mudpie_', 'SapphireSloth', 'nailgun_ned', 'PrairieFox', 'bathmat', 'VoltageVole',
  'fishstick', 'RogueTeacup', 'kn1tcap_', 'MapleMoth', 'eggtimer', 'CoconutCrabby', 'barnowl', 'DieselDaisy',
  'gr1ndstone_', 'LavaLampLou', 'papercut', 'TwilightTuna', 'swingset', 'BadgerByte', 'nutmeg42', 'StoneOtter',
  'oilslick', 'FrozenPeas_', 'camelbell11', 'RowboatRon', 'jigsaw_j', 'VantageYak', 'c1nnamon', 'GarageGoblin',
  'lampwick', 'SilverSpud', 'tr4mstop17', 'HickoryHank', 'ripplechip', 'OutbackOwl', 'wetcement', 'PolygonPig',
  'foghorn_', 'CrystalCarp_', 'snailmail', 'BuffaloBen', 'tarmac_', 'RhubarbRex', 'v4nillabean', 'TrenchCoot',
  'seagullsteal5', 'AlpineAsh', 'gravyboat', 'MeteorMike', 'bogwater_', 'QuillPig', 'sp4rkplug', 'DoubleDecaf',
  'hillside_', 'PaperTiger_9', 'clothesline11', 'NutcrackerN', 'dampmatch', 'OceanOnion', 'b1rdbath_', 'SaddleSam',
  'chimneysoot', 'RoundaboutR', 'walnutwill', 'ElectricEmu', 'ovenmitt3', 'ParkingLotP', 'thistle_t', 'MarmotMayor',
  'w1ndsock', 'TempleToad', 'cr0ssword', 'VinylVulture', 'reedbed_', 'BootlegBear', 'shoelace', 'LighthouseLen',
  'canoetrip', 'StaticSwan_', 'jellyjar42', 'FalconFluff', 'handrail', 'MammothMilk', 'gl0wstick_', 'CarpetShark',
  'overcast_o', 'PuffinPunch', 'nightlight_n', 'RiverRadish', 'lintroller', 'SunnyShark', 'yardsale_', 'KettleKraken',
  'drumroll17', 'OrchidOx', 'st1cker', 'MuskratMo', 'quarryman_', 'TropicTaxi', 'fencepost3', 'BlueberryBrawl',
  'dewdrop_d', 'ArcadeAcorn', 'm0sscarpet', 'CoyoteCart', 'hailmary_h', 'PlaidPanda', 'rusthook_', 'SnowboundSeb',
  'teacup_t', 'VortexVole', 'f1shhook', 'CabinCreek', 'greasefire_', 'WalrusWagon', 'loafers42', 'TangerineTom',
  'snooze_btn', 'IcebergIan', 'p1llowfort', 'DesertDonut', 'earlybird_e', 'HammockHenry', 'wildoats', 'RetroRhino',
  'cobweb_c', 'JackdawJoe', 'sl1pstream', 'PantryMoth', 'halfpipe_h', 'WhiskerWill', 'breadknife', 'OzoneOwl',
  'thumbtack_', 'GullGang', 'ox1dized', 'SycamoreSy', 'lockernumber9', 'MangroveMax', 'drywinter_', 'TeakTiger',
  'saucepan3', 'FirewoodFin', 'sh0ebox', 'NorthwindN', 'hopscotch', 'BanjoBadger_', 'streetlamp5', 'PeachPit',
  'waterbed', 'KoalaKart', 'r0ofrack42', 'DustDevilDee', 'elbowroom', 'RyeBreadRy', 'campstove_', 'TinselToad',
  'puffjacket11', 'LagoonLlama', 'quiltpatch', 'ZeppelinZak', 'mailbox_m', 'CoralComet', 'g4rlicknot', 'BisonBrew',
  'spilledink17', 'HarvestHog', 'upstairs', 'YonderYak', 'vendingmach1ne', 'OystersOnly', 'ratchet_r', 'PlumpSwan',
  'dirtroad_', 'FiddleFern', 'sn4pdragon', 'ToucanTim', 'coldtoast_', 'IronwoodIvy', 'treehouse_t', 'BuzzardBus',
  'muffintin', 'RainforestRob', 'n1ckeljar9', 'CrateDigger', 'sleepytrain_', 'PistachioPat', 'halogen_h', 'ElkOnIce',
  'cardindex', 'MintCondor_', 'sinkhole_', 'GondolaGus', 'toadstool11', 'UmbrellaUma', 'pinwheel', 'SquidInkSid',
  'f4rmgate', 'TulipTank', 'wardrobe_w', 'CrowbarCarl', 'jumpercable', 'OtterlyDone', 'bubblebath', 'HyenaHat_',
  'trapdoor_t', 'AniseedAl', 'scarecrow_s', 'MothOnFire', 'dishsoap', 'VolcanoVal', 'pl4tform9', 'GiraffeGrip',
  'wetnoodle5', 'BriskWalk', 'patchcable', 'LlamaLoop', 'backporch42', 'SeaweedSean', 'cl1ffnote', 'RustedRobin',
  'tablelamp_', 'OnionRingO', 'fluorescent', 'PelicanPie', 'squeakywheel', 'NachoAverageJoe', 't0llbooth_', 'CricketCliff',
  'lukewarm_l', 'DriveThruDrew', 'ebbandflow17', 'BeetleBailer_', 'upsidecake', 'MuleTrain', 'cardb0ard_c', 'JuniperJay',
  'stepladder', 'FerretFax', 'coinpurse_', 'PorcupineP', 'skylark_s', 'HotCocoaCo', 'w00denspoon', 'AvalancheAl',
  'bargainbin', 'StingrayStu', 'dustjacket_', 'CurlyKale', 'k3ttlecorn', 'MooseCaboose', 'rumbleseat_', 'TidalTim',
  'nosebleed_n', 'GrassyGnoll', 'pothole_p', 'InchwormIke', 'longjohns', 'LobsterLift', 'bricklayer_b', 'ZebraZone_',
  'tr4shpanda17', 'HedgehogHal', 'coldfront', 'SundaySnail', 'rainjacket3', 'BarnacleBo', 'l1ghtbulb', 'DozerDog',
  'TeapotTony', 'gr4velroad', 'CobbleKid', 'ShyLighthouse', 'twowetboots', 'PapayaPilot', 'lostumbrella', 'FoggyFerris',
  'bikewithoutwheels', 'SirSoggy', 'MrHaystack', 'dadsoldcoat', 'YetiInJune', 'notyourtoast', 'HalfABagel', 'BearOnABus',
  'sleeptil9', 'GooseOnDuty', 'mopbucket5', 'aLittleMoss', 'tenthcoffee', 'CornerTable', 'LateForDinner', 'redumbrella3',
  'JustOneOtter', 'wrongstaircase', 'PocketGravel', 'Sixteen_Spoons', 'backseatbear', 'VeryTallShed', 'lowbattery4', 'HumbleBeet',
  'PlankInspector', 'OakAndRye', 'squintyfox', 'BeigeAlert', 'TheSpareTire', 'warmpuddle', 'm1ntgarage', 'TaxiToNowhere',
  'LostMyRemote', 'FridayFerry', 'c0ldporch', 'GrimCarrot', 'HeavyFeather', 'loudmoth', 'WoodenShark', 'sandy_keyboard',
  'RainOnTuesday', 'MossyMike', 'OneMoreTram', 'FlatPancho', 'dimmerswitch', 'LongWayRound', 'softgravel', 'TinyTrombone',
  'KettleCorny', 'brokenstapler', 'BusStopBob', 'NoSignal_Nora', 'slowelevator', 'ElevenOwls', 'WetCement88', 'lemonstaircase',
  'QuarterPastFox', 'DryDockDan', 'rustyspoke', 'OtherwiseOtter', 'cr4ckedmug', 'GentleCrab', 'floorboard9', 'TwoLeftGloves',
  'SmallTalkSam', 'ParcelPete', 'creakydoor', 'MondayMoose', 'hidinginahedge', 'BorrowedLadder', 'JamOnBothSides', 'pinkthermos',
  'StuckZipper', 'WindyWendell', 'k1tchenlight', 'CousinOfOtter', 'emptyfishtank', 'PlainBiscuit', 'OverdueBook', 'sockthief',
];
// Steam-style personas: made up in the way people name their accounts (plain words, jokes, leetspeak, gun and
// map talk), so the feed reads like a public server without naming anyone.
const PERSONAS = [
  'big chungus', 'doinkdoink', 'xX_sn1per_Xx', 'ferret in a hat', 'certified hood classic', 'moms credit card',
  'just a chill guy', '1tap merchant', 'silver forever', 'dad gamer 43', 'awp or nothing', 'kebab',
  'Sir Peeksalot', 'skins > aim', 'no mic sorry', 'eco round', 'smurfing again', 'boost me pls',
  'unranked andy', 'fps_dips', 'polish jerry', 'baguette', 'Mr. Wallbang', 'nade stack',
  'grandmas glock', 'retake king', 'tilted tuesday', 'lurk lord', 'ninja defuse', 'baiter',
  'clutch or kick', 'hold w', 'deagle diva', 'spray n pray', 'flashbang fred', 'smoke criminal',
  'the entry frag', 'molly mayhem', 'rush b no stop', 'csgo veteran', 'boomer aim', 'tap tap tap',
  'one deag', 'full send', 'pls no kick', 'i carry', 'ez4me', 'wifi warrior', 'ping 240',
  'lag compensator', 'bunny hopper', 'strafe god', 'jumpthrow', 'bhop andy', 'surf daddy',
  'rat main', 'vent peeker', 'plant on me', 'save gun', 'force buy', 'full eco', 'drop me awp',
  'stack a', 'b site only', 'mid to b', 'long doors', 'catwalk', 'banana enjoyer', 'ivy rat',
  'heaven sniper', 'boost hell', 'one way smoke', 'popflash', 'counterstrafe', 'tagged',
  'crosshair placement', 'prefire', 'wide peek', 'jiggle peek', 'shoulder peek', 'off angle',
  'xd', 'lol', 'gg wp', 'gl hf', 'nt', 'ns', 'wp', 'ff', 'brb', 'afk', 'ggez', 'ty',
  'kevin', 'steve from accounting', 'gary', 'big mike', 'lil timmy', 'uncle bob', 'tommy',
  'dmitri', 'sasha', 'vova', 'igor', 'pavel', 'alexei', 'kuba', 'mateusz', 'jonas', 'lukas',
  'felix', 'emil', 'otto', 'henrik', 'mads', 'rasmus', 'tobias', 'jesper', 'mikkel', 'pierre',
  'theo', 'gaston', 'diego', 'pablo', 'mateo', 'joao', 'gabriel', 'rafael', 'thiago',
  'kenji', 'haruto', 'minjun', 'jiho', 'wei', 'chen', 'arjun', 'rohan', 'ahmed', 'omar',
  'yusuf', 'emre', 'kaan', 'burak', 'nikola', 'luka', 'marko', 'stefan', 'andrei', 'bogdan',
  'pepega', 'kekw', 'monkaS', 'copium', 'sadge', 'pog', 'catJAM', 'peepoHappy', 'omegalul',
  'shrek', 'donkey', 'sigma', 'goblin', 'gremlin', 'potato', 'toaster', 'microwave',
  'fridge', 'lamp', 'chair', 'carrot', 'pickle', 'noodle', 'dumpling', 'burrito', 'quesadilla',
  'nugget', 'waffle', 'pancake', 'muffin', 'cookie', 'brownie', 'donut', 'bagel', 'pretzel',
  'mango', 'kiwi', 'banana', 'coconut', 'avocado', 'cabbage', 'onion', 'garlic', 'pepper',
  'xX_Dark_Xx', 'xXProSniperXx', 'x_Shadow_x', 'NoScope420', 'HeadHunter99', 'Killer2007',
  'Sniper_Elite', 'DeathStrike', 'BlackOps', 'DarkKnight', 'SilentKiller', 'NightHawk',
  'ShadowWolf', 'IceCold', 'FireStorm', 'ThunderBolt', 'StormBreaker', 'BloodHound',
  'GhostRider', 'SoulReaper', 'DeathAngel', 'DemonSlayer', 'DragonSlayer', 'WolfPack',
  'LoneWolf', 'AlphaWolf', 'RedDragon', 'BlueFalcon', 'GreenArrow', 'WhiteTiger',
  'BlackPanther', 'GoldenEagle', 'SilverFox', 'IronFist', 'SteelHeart', 'StoneCold',
  'm0nkey', 'b0ss', 'h4ck3r', 'n00b', 'pwn3d', 'r3kt', 'l33t', 'sk1ll', '4im', 'h3adsh0t',
  'cl4p', 'fr4g', 'w4llh4ck', 'sp1nb0t', '1337', 'g0d', 'n1ce', 'w33b', 'b0t', 'sm0ke',
  'old man jenkins', 'wife said 1 more', 'gf is calling', 'mom says bed', 'homework later',
  'school tomorrow', 'night shift', 'work at 6', 'insomnia', 'caffeine', 'energy drink',
  'monster', 'redbull', 'coffee', 'tea time', 'milk', 'juice', 'soda', 'water bottle',
  'Swedish Meatball', 'Danish Pastry', 'Finnish Line', 'Polish Cow', 'French Toast', 'German Engineering',
  'Brazilian Ping', 'Russian Roulette', 'Aussie Mate', 'Kiwi Bird', 'Canadian Sorry', 'Texas Toast',
  'bot jeff', 'not a bot', 'definitely human', 'real player', 'trust me', 'vac proof',
  'overwatch victim', 'reported', 'prime', 'non prime', 'fresh account', 'level 1',
  'global elite', 'supreme', 'legendary eagle', 'gold nova', 'silver 2', 'faceit 10',
  'premier 20k', 'premier 5k', 'wingman king', 'deathmatch hero', 'casual enjoyer', 'arms race',
  'hostage rescuer', 'bomb carrier', 'defuse kit', 'zeus x27', 'negev spray', 'nova god',
  'scout jumper', 'r8 revolver', 'p90 rush', 'mac10 abuser', 'sawed off', 'mag7',
  'tec9 spam', 'cz auto', 'five seven', 'dual berettas', 'p250 eco', 'usp tap',
  'krieg', 'aug scope', 'famas burst', 'galil', 'm249', 'xm1014', 'mp9', 'mp7', 'ump',
  'bizon', 'ssg08', 'scar20', 'g3sg1', 'kukri', 'karambit', 'butterfly', 'bayonet', 'huntsman',
];
const PLAYER_NAMES = Object.freeze([...new Map([...HANDLES, ...PERSONAS].map(name => [name.toLowerCase(), name])).values()]);

/** 32-bit string hash (FNV-1a). */
function hashSeed(text) {
  let hash = 2166136261;
  for (const char of String(text)) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function seededRandom(seed) {
  let state = hashSeed(seed) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A stable name for each player index: `book(0)`, `book(1)`, ... are different handles, in an order set by `seed`,
 * and none of them is in `avoid` (the player's own name, whatever its case). The same seed always gives the same book.
 */
export function createNameBook(seed, avoid = []) {
  const taken = new Set(avoid.map(name => String(name ?? '').trim().toLowerCase()).filter(Boolean));
  const pool = PLAYER_NAMES.filter(name => !taken.has(name.toLowerCase()));
  const random = seededRandom(`names:${seed}`);
  for (let index = pool.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [pool[index], pool[swap]] = [pool[swap], pool[index]];
  }
  return index => {
    const slot = ((Math.trunc(index) % 4096) + 4096) % 4096;
    const lap = Math.floor(slot / pool.length);
    return lap ? `${pool[slot % pool.length]}${lap + 1}` : pool[slot];
  };
}

const takeBooks = new WeakMap();
/** A name seed that belongs to one take, so its feed reads the same every time it is previewed or rendered. */
export function takeNameSeed(replay) {
  const first = replay?.frames?.[0];
  return [replay?.mapId, replay?.checkpointId ?? '', replay?.frames?.length ?? 0, replay?.tickRate ?? 0,
    first ? [first.x, first.y, first.z].map(value => Math.round((value ?? 0) * 100)).join(',') : ''].join('|');
}

/** The name book for a take, kept per (take, player name). */
export function takeNameBook(replay, ownName) {
  if (!replay || typeof replay !== 'object') return createNameBook('take', [ownName]);
  let books = takeBooks.get(replay);
  if (!books) { books = new Map(); takeBooks.set(replay, books); }
  const key = String(ownName ?? '').trim().toLowerCase();
  if (!books.has(key)) books.set(key, createNameBook(takeNameSeed(replay), [ownName]));
  return books.get(key);
}

// ---------------------------------------------------------------------------------------------------------
// Weapon icons: Counter-Strike 2's own `panorama/images/icons/equipment` art, by the name the app gives the weapon.

const WEAPON_ICONS = Object.freeze({
  'ak-47': 'ak47', 'm4a4': 'm4a1', 'm4a1-s': 'm4a1_silencer', 'galil ar': 'galilar', 'famas': 'famas', 'sg 553': 'sg556', 'aug': 'aug',
  'awp': 'awp', 'ssg 08': 'ssg08', 'g3sg1': 'g3sg1', 'scar-20': 'scar20',
  'glock-18': 'glock', 'usp-s': 'usp_silencer', 'p250': 'p250', 'desert eagle': 'deagle', 'five-seven': 'fiveseven', 'tec-9': 'tec9',
  'cz75-auto': 'cz75a', 'p2000': 'hkp2000', 'r8 revolver': 'revolver', 'dual berettas': 'elite',
  'mp9': 'mp9', 'mac-10': 'mac10', 'mp7': 'mp7', 'mp5-sd': 'mp5sd', 'ump-45': 'ump45', 'p90': 'p90', 'pp-bizon': 'bizon',
  'nova': 'nova', 'xm1014': 'xm1014', 'sawed-off': 'sawedoff', 'mag-7': 'mag7', 'm249': 'm249', 'negev': 'negev',
  't default knife': 'knife_t', 'ct default knife': 'knife', 'karambit': 'knife_karambit', 'm9 bayonet': 'knife_m9_bayonet',
  'butterfly knife': 'knife_butterfly', 'bayonet': 'bayonet', 'flip knife': 'knife_flip', 'gut knife': 'knife_gut',
  'huntsman knife': 'knife_tactical', 'falchion knife': 'knife_falchion', 'bowie knife': 'knife_survival_bowie',
  'shadow daggers': 'knife_push', 'ursus knife': 'knife_ursus', 'navaja knife': 'knife_gypsy_jackknife',
  'stiletto knife': 'knife_stiletto', 'talon knife': 'knife_widowmaker', 'classic knife': 'knife_css', 'paracord knife': 'knife_cord',
  'survival knife': 'knife_canis', 'nomad knife': 'knife_outdoor', 'skeleton knife': 'knife_skeleton', 'kukri knife': 'knife_kukri',
  'he grenade': 'hegrenade', 'flashbang': 'flashbang', 'smoke grenade': 'smokegrenade', 'decoy grenade': 'decoy',
  'molotov': 'inferno', 'incendiary grenade': 'inferno',
});

/** The equipment icon id of a Counter-Strike weapon by its name, or null: a weapon without an icon of its own is shown by name. */
export const weaponIconId = name => WEAPON_ICONS[String(name ?? '').trim().toLowerCase()] ?? null;

const iconUrls = new Map();
/** A data: URL for an icon, for <img> and canvas drawing. Null for an id that is not in the set. */
export function noticeIconUrl(id) {
  const icon = noticeIcon(id);
  if (!icon) return null;
  if (!iconUrls.has(icon)) iconUrls.set(icon, iconUrl(icon));
  return iconUrls.get(icon);
}

/** An icon's width at the notice's 24 px height, in 1080p px. */
export function noticeIconWidth(id) {
  const icon = noticeIcon(id);
  return icon ? icon.width * NOTICE.iconHeight / icon.height : 0;
}

/**
 * What a notice shows, left to right, in the order of Panorama's snippet: [blind mark] killer [in-air mark] weapon
 * [no-scope] [through-smoke] [wallbang] [headshot] [suicide mark] victim. Icons are { kind: 'icon', id, ... } and names
 * { kind: 'name', text, team, killer }. A weapon without an icon is { kind: 'weapon', text }.
 */
export function noticeParts(notice) {
  const parts = [];
  const icon = (id, extra) => { if (noticeIcon(id)) parts.push({ kind: 'icon', id, ...extra }); };
  if (notice.attackerBlind) icon('blind_kill');
  if (!notice.suicide) parts.push({ kind: 'name', text: notice.killer.name, team: notice.killer.team, killer: true });
  if (notice.inAir) icon('inairkill', { marginRight: NOTICE.inAir.marginRight, lift: NOTICE.inAir.lift });
  if (!notice.suicide) {
    if (noticeIcon(notice.weapon)) icon(notice.weapon);
    else if (notice.weaponName) parts.push({ kind: 'weapon', text: notice.weaponName });
  }
  if (notice.noscope) icon('noscope');
  if (notice.throughSmoke) icon('smoke_kill');
  if (notice.penetrate) icon('penetrate');
  if (notice.headshot) icon('icon_headshot');
  if (notice.suicide) icon('icon_suicide');
  parts.push({ kind: 'name', text: notice.victim.name, team: notice.victim.team, killer: false });
  return parts;
}

/** Name label font in px: 16, or 15 black-weight with 0.5 px letter spacing when the player made the kill. */
export const labelFont = local => (local === 'killer' ? NOTICE.killerFont : NOTICE.font);
