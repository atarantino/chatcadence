/** Logos for the standings image. Icons are from Font Awesome Free, CC BY 4.0: see CREDITS.md. */
import {
  faBaby, faBaseball, faBasketball, faBeerMugEmpty, faBolt, faBook, faBriefcase, faCampground, faCar, faCat,
  faChessKnight, faCode, faCrown, faDice, faDog, faDumbbell, faFaceLaugh, faFilm, faFire, faFootball, faFutbol,
  faGamepad, faGhost, faGolfBallTee, faGraduationCap, faGuitar, faHeart, faHockeyPuck, faHouse, faMedal,
  faMountain, faMugHot, faMusic, faPaw, faPersonBiking, faPersonHiking, faPersonRunning, faPizzaSlice, faPlane,
  faPuzzlePiece, faRocket, faSeedling, faStar, faTableTennisPaddleBall, faTree, faTrophy, faUmbrellaBeach,
  faUsers, faUtensils, faVolleyball, faWineGlass,
} from "@fortawesome/free-solid-svg-icons";

export interface Icon { label: string; width: number; height: number; path: string }
type Source = { icon: readonly [number, number, unknown, unknown, string | string[]] };

const icon = (label: string, { icon: [width, height, , , path] }: Source): Icon =>
  ({ label, width, height, path: [path].flat().join(" ") });

/** The football is drawn specially on the image; the rest go inside a speech bubble. */
const RAT = [
  // Hat
  "M58 30L62 12C64 0 78 0 100 6C122 0 136 0 138 12L142 30z", "M57 35H143L146 46H172Q179 46 179 51T172 56H28Q21 56 21 51T28 46H54z",
  // Ears, each with a hole
  "M0 92a30 30 0 0 1 60 0a30 30 0 0 1-60 0z", "M140 92a30 30 0 0 1 60 0a30 30 0 0 1-60 0z",
  "M14 92a15 15 0 0 0 30 0a15 15 0 0 0-30 0z", "M156 92a15 15 0 0 0 30 0a15 15 0 0 0-30 0z",
  // Face, with holes for the eyes and nose
  "M100 178C86 178 80 164 72 150C58 128 46 110 46 88C46 76 48 70 53 64H147C152 70 154 76 154 88C154 110 142 128 128 150C120 164 114 178 100 178z",
  "M66 88a11 11 0 0 0 22 7z", "M134 88L112 95a11 11 0 0 0 22-7z",
  "M100 166C106 166 112 160 112 156C112 152 106 150 100 150C94 150 88 152 88 156C88 160 94 166 100 166z",
  // Teeth and whiskers
  "M88 180H98V198H92Q88 198 88 194z", "M102 180H112V194Q112 198 108 198H102z",
  "M62 140L22 132V137L64 145z", "M66 152L26 160L27 165L69 157z", "M138 140L178 132V137L136 145z", "M134 152L174 160L173 165L131 157z",
].join("");

export const ICONS = new Map<string, Icon>([
  ["chat", {
    label: "Chat", width: 156, height: 120,
    path: "M10 38v44M44 14v92M78 10v100M112 25v70M146 42v36".replace(/M(\d+) (\d+)v(\d+)/g,
      (_, x, y, tall) => `M${x - 10} ${y}a10 10 0 0 1 20 0v${tall}a10 10 0 0 1-20 0z`),
  }],
  ["rat", { label: "Rat", width: 200, height: 198, path: RAT }],
  ["football", icon("Football", faFootball)],
  ["basketball", icon("Basketball", faBasketball)],
  ["baseball", icon("Baseball", faBaseball)],
  ["futbol", icon("Soccer", faFutbol)],
  ["volleyball", icon("Volleyball", faVolleyball)],
  ["hockey-puck", icon("Hockey", faHockeyPuck)],
  ["golf-ball-tee", icon("Golf", faGolfBallTee)],
  ["table-tennis-paddle-ball", icon("Table tennis", faTableTennisPaddleBall)],
  ["dumbbell", icon("Gym", faDumbbell)],
  ["person-running", icon("Running", faPersonRunning)],
  ["person-biking", icon("Cycling", faPersonBiking)],
  ["person-hiking", icon("Hiking", faPersonHiking)],
  ["trophy", icon("Trophy", faTrophy)],
  ["medal", icon("Medal", faMedal)],
  ["crown", icon("Crown", faCrown)],
  ["star", icon("Star", faStar)],
  ["fire", icon("Fire", faFire)],
  ["bolt", icon("Lightning", faBolt)],
  ["heart", icon("Heart", faHeart)],
  ["face-laugh", icon("Laughing face", faFaceLaugh)],
  ["ghost", icon("Ghost", faGhost)],
  ["gamepad", icon("Video games", faGamepad)],
  ["dice", icon("Board games", faDice)],
  ["chess-knight", icon("Chess", faChessKnight)],
  ["puzzle-piece", icon("Puzzle", faPuzzlePiece)],
  ["music", icon("Music", faMusic)],
  ["guitar", icon("Guitar", faGuitar)],
  ["film", icon("Movies", faFilm)],
  ["book", icon("Books", faBook)],
  ["graduation-cap", icon("School", faGraduationCap)],
  ["briefcase", icon("Work", faBriefcase)],
  ["code", icon("Code", faCode)],
  ["rocket", icon("Rocket", faRocket)],
  ["house", icon("Home", faHouse)],
  ["users", icon("People", faUsers)],
  ["baby", icon("Baby", faBaby)],
  ["dog", icon("Dog", faDog)],
  ["cat", icon("Cat", faCat)],
  ["paw", icon("Paw", faPaw)],
  ["utensils", icon("Food", faUtensils)],
  ["pizza-slice", icon("Pizza", faPizzaSlice)],
  ["mug-hot", icon("Coffee", faMugHot)],
  ["beer-mug-empty", icon("Beer", faBeerMugEmpty)],
  ["wine-glass", icon("Wine", faWineGlass)],
  ["plane", icon("Travel", faPlane)],
  ["car", icon("Cars", faCar)],
  ["mountain", icon("Mountain", faMountain)],
  ["umbrella-beach", icon("Beach", faUmbrellaBeach)],
  ["campground", icon("Camping", faCampground)],
  ["tree", icon("Tree", faTree)],
  ["seedling", icon("Garden", faSeedling)],
]);
