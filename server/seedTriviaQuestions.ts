import { storage } from './storage';

interface QuestionData {
  interest: string;
  difficulty: string;
  question: string;
  correctAnswer: string;
  wrongAnswers: string[];
  isActive?: boolean;
}

const sampleQuestions: QuestionData[] = [
  // Technology - Easy
  { interest: 'Technology', difficulty: 'easy', question: 'What does HTML stand for?', correctAnswer: 'HyperText Markup Language', wrongAnswers: ['Hyper Transfer Markup Language', 'High Tech Modern Language', 'Home Tool Markup Language'] },
  { interest: 'Technology', difficulty: 'easy', question: 'What does CPU stand for?', correctAnswer: 'Central Processing Unit', wrongAnswers: ['Central Power Unit', 'Computer Processing Unit', 'Core Processing Unit'] },
  { interest: 'Technology', difficulty: 'easy', question: 'What company created the iPhone?', correctAnswer: 'Apple', wrongAnswers: ['Samsung', 'Google', 'Microsoft'] },
  { interest: 'Technology', difficulty: 'easy', question: 'What is the most popular programming language in 2024?', correctAnswer: 'Python', wrongAnswers: ['Java', 'C++', 'Ruby'] },
  { interest: 'Technology', difficulty: 'easy', question: 'What does USB stand for?', correctAnswer: 'Universal Serial Bus', wrongAnswers: ['United System Bus', 'Universal System Board', 'Unified Serial Board'] },

  // Technology - Medium
  { interest: 'Technology', difficulty: 'medium', question: 'Which company developed the React framework?', correctAnswer: 'Facebook', wrongAnswers: ['Google', 'Twitter', 'Microsoft'] },
  { interest: 'Technology', difficulty: 'medium', question: 'What year was the first iPhone released?', correctAnswer: '2007', wrongAnswers: ['2005', '2008', '2009'] },
  { interest: 'Technology', difficulty: 'medium', question: 'What does API stand for?', correctAnswer: 'Application Programming Interface', wrongAnswers: ['Advanced Programming Interface', 'Application Process Integration', 'Automated Programming Interface'] },
  { interest: 'Technology', difficulty: 'medium', question: 'Which protocol is used for secure web communication?', correctAnswer: 'HTTPS', wrongAnswers: ['FTP', 'SMTP', 'SSH'] },
  { interest: 'Technology', difficulty: 'medium', question: 'What is the time complexity of binary search?', correctAnswer: 'O(log n)', wrongAnswers: ['O(n)', 'O(n^2)', 'O(1)'] },

  // Technology - Hard
  { interest: 'Technology', difficulty: 'hard', question: 'Who is credited with inventing the World Wide Web?', correctAnswer: 'Tim Berners-Lee', wrongAnswers: ['Bill Gates', 'Steve Jobs', 'Linus Torvalds'] },
  { interest: 'Technology', difficulty: 'hard', question: 'What is the CAP theorem in distributed systems?', correctAnswer: 'Consistency, Availability, Partition tolerance', wrongAnswers: ['Capacity, Access, Performance', 'Control, Autonomy, Persistence', 'Cache, API, Protocol'] },
  { interest: 'Technology', difficulty: 'hard', question: 'Which sorting algorithm has the best worst-case time complexity?', correctAnswer: 'Merge Sort', wrongAnswers: ['Quick Sort', 'Bubble Sort', 'Selection Sort'] },
  { interest: 'Technology', difficulty: 'hard', question: 'What is the maximum size of IPv4 address space?', correctAnswer: '4.3 billion addresses', wrongAnswers: ['1 billion addresses', '10 billion addresses', '100 billion addresses'] },
  { interest: 'Technology', difficulty: 'hard', question: 'Which database uses the Raft consensus algorithm?', correctAnswer: 'etcd', wrongAnswers: ['MySQL', 'PostgreSQL', 'MongoDB'] },

  // Sports - Easy
  { interest: 'Sports', difficulty: 'easy', question: 'How many players are on a soccer team?', correctAnswer: '11', wrongAnswers: ['9', '10', '12'] },
  { interest: 'Sports', difficulty: 'easy', question: 'What sport is played at Wimbledon?', correctAnswer: 'Tennis', wrongAnswers: ['Golf', 'Cricket', 'Badminton'] },
  { interest: 'Sports', difficulty: 'easy', question: 'How many points is a touchdown worth in American football?', correctAnswer: '6', wrongAnswers: ['7', '5', '8'] },
  { interest: 'Sports', difficulty: 'easy', question: 'What color is the center circle in a basketball court?', correctAnswer: 'Usually painted to match team colors', wrongAnswers: ['Always red', 'Always blue', 'Always yellow'] },
  { interest: 'Sports', difficulty: 'easy', question: 'How many rings are in the Olympic logo?', correctAnswer: '5', wrongAnswers: ['4', '6', '7'] },

  // Sports - Medium
  { interest: 'Sports', difficulty: 'medium', question: 'Who holds the record for most home runs in a single MLB season?', correctAnswer: 'Barry Bonds', wrongAnswers: ['Babe Ruth', 'Mark McGwire', 'Sammy Sosa'] },
  { interest: 'Sports', difficulty: 'medium', question: 'What is the only Grand Slam tennis tournament played on grass?', correctAnswer: 'Wimbledon', wrongAnswers: ['US Open', 'French Open', 'Australian Open'] },
  { interest: 'Sports', difficulty: 'medium', question: 'How long is a marathon?', correctAnswer: '26.2 miles', wrongAnswers: ['20 miles', '25 miles', '30 miles'] },
  { interest: 'Sports', difficulty: 'medium', question: 'Which country won the first FIFA World Cup?', correctAnswer: 'Uruguay', wrongAnswers: ['Brazil', 'Argentina', 'Italy'] },
  { interest: 'Sports', difficulty: 'medium', question: 'What is the height of a regulation basketball hoop?', correctAnswer: '10 feet', wrongAnswers: ['9 feet', '11 feet', '12 feet'] },

  // Sports - Hard
  { interest: 'Sports', difficulty: 'hard', question: 'Who was the youngest player to score 10,000 NBA points?', correctAnswer: 'LeBron James', wrongAnswers: ['Kobe Bryant', 'Michael Jordan', 'Kevin Durant'] },
  { interest: 'Sports', difficulty: 'hard', question: 'What is the maximum break in snooker?', correctAnswer: '147', wrongAnswers: ['155', '140', '150'] },
  { interest: 'Sports', difficulty: 'hard', question: 'Which boxer was known as "The Greatest"?', correctAnswer: 'Muhammad Ali', wrongAnswers: ['Mike Tyson', 'Floyd Mayweather', 'Joe Louis'] },
  { interest: 'Sports', difficulty: 'hard', question: 'What year did the NHL expand to 32 teams?', correctAnswer: '2021', wrongAnswers: ['2019', '2020', '2022'] },
  { interest: 'Sports', difficulty: 'hard', question: 'Who has won the most Tour de France titles?', correctAnswer: 'Lance Armstrong (later stripped)', wrongAnswers: ['Miguel Indurain', 'Eddy Merckx', 'Jacques Anquetil'] },

  // Food - Easy
  { interest: 'Food', difficulty: 'easy', question: 'What is the main ingredient in guacamole?', correctAnswer: 'Avocado', wrongAnswers: ['Tomato', 'Pepper', 'Onion'] },
  { interest: 'Food', difficulty: 'easy', question: 'What type of pasta is shaped like a bow tie?', correctAnswer: 'Farfalle', wrongAnswers: ['Penne', 'Fusilli', 'Rigatoni'] },
  { interest: 'Food', difficulty: 'easy', question: 'What is the main ingredient in hummus?', correctAnswer: 'Chickpeas', wrongAnswers: ['Lentils', 'White beans', 'Black beans'] },
  { interest: 'Food', difficulty: 'easy', question: 'Which country is sushi from?', correctAnswer: 'Japan', wrongAnswers: ['China', 'Korea', 'Thailand'] },
  { interest: 'Food', difficulty: 'easy', question: 'What fruit is wine made from?', correctAnswer: 'Grapes', wrongAnswers: ['Apples', 'Berries', 'Plums'] },

  // Food - Medium
  { interest: 'Food', difficulty: 'medium', question: 'What is the most expensive spice in the world by weight?', correctAnswer: 'Saffron', wrongAnswers: ['Vanilla', 'Cardamom', 'Cinnamon'] },
  { interest: 'Food', difficulty: 'medium', question: 'What does umami taste like?', correctAnswer: 'Savory', wrongAnswers: ['Sweet', 'Sour', 'Bitter'] },
  { interest: 'Food', difficulty: 'medium', question: 'Which country invented the croissant?', correctAnswer: 'Austria', wrongAnswers: ['France', 'Italy', 'Germany'] },
  { interest: 'Food', difficulty: 'medium', question: 'What is the main ingredient in traditional Japanese miso soup?', correctAnswer: 'Fermented soybeans', wrongAnswers: ['Tofu', 'Seaweed', 'Fish'] },
  { interest: 'Food', difficulty: 'medium', question: 'Which nut is used to make marzipan?', correctAnswer: 'Almond', wrongAnswers: ['Cashew', 'Walnut', 'Hazelnut'] },

  // Food - Hard
  { interest: 'Food', difficulty: 'hard', question: 'What is the Scoville scale used to measure?', correctAnswer: 'Spiciness of peppers', wrongAnswers: ['Sweetness of fruits', 'Acidity of foods', 'Saltiness of dishes'] },
  { interest: 'Food', difficulty: 'hard', question: 'Which chef has the most Michelin stars in history?', correctAnswer: 'Joël Robuchon', wrongAnswers: ['Gordon Ramsay', 'Alain Ducasse', 'Thomas Keller'] },
  { interest: 'Food', difficulty: 'hard', question: 'What is the name of the traditional Peruvian dish made from raw fish?', correctAnswer: 'Ceviche', wrongAnswers: ['Sashimi', 'Tiradito', 'Carpaccio'] },
  { interest: 'Food', difficulty: 'hard', question: 'Which country consumes the most chocolate per capita?', correctAnswer: 'Switzerland', wrongAnswers: ['Belgium', 'Germany', 'United States'] },
  { interest: 'Food', difficulty: 'hard', question: 'What is the main ingredient in a traditional French bouillabaise?', correctAnswer: 'Fish', wrongAnswers: ['Beef', 'Chicken', 'Lamb'] },

  // Music - Easy
  { interest: 'Music', difficulty: 'easy', question: 'Who is known as the "King of Pop"?', correctAnswer: 'Michael Jackson', wrongAnswers: ['Elvis Presley', 'Prince', 'Justin Timberlake'] },
  { interest: 'Music', difficulty: 'easy', question: 'How many strings does a standard guitar have?', correctAnswer: '6', wrongAnswers: ['4', '5', '7'] },
  { interest: 'Music', difficulty: 'easy', question: 'Which band sang "Bohemian Rhapsody"?', correctAnswer: 'Queen', wrongAnswers: ['The Beatles', 'Led Zeppelin', 'Pink Floyd'] },
  { interest: 'Music', difficulty: 'easy', question: 'What instrument does a pianist play?', correctAnswer: 'Piano', wrongAnswers: ['Organ', 'Synthesizer', 'Harpsichord'] },
  { interest: 'Music', difficulty: 'easy', question: 'Who sang "Rolling in the Deep"?', correctAnswer: 'Adele', wrongAnswers: ['Taylor Swift', 'Beyoncé', 'Rihanna'] },

  // Music - Medium
  { interest: 'Music', difficulty: 'medium', question: 'What year did The Beatles release "Abbey Road"?', correctAnswer: '1969', wrongAnswers: ['1967', '1970', '1968'] },
  { interest: 'Music', difficulty: 'medium', question: 'Which classical composer was deaf?', correctAnswer: 'Beethoven', wrongAnswers: ['Mozart', 'Bach', 'Chopin'] },
  { interest: 'Music', difficulty: 'medium', question: 'What is the real name of rapper Eminem?', correctAnswer: 'Marshall Mathers', wrongAnswers: ['Mark Matthews', 'Michael Masters', 'Martin Michaels'] },
  { interest: 'Music', difficulty: 'medium', question: 'Which music festival is held in Indio, California?', correctAnswer: 'Coachella', wrongAnswers: ['Lollapalooza', 'Bonnaroo', 'Glastonbury'] },
  { interest: 'Music', difficulty: 'medium', question: 'What is the highest male singing voice?', correctAnswer: 'Countertenor', wrongAnswers: ['Tenor', 'Alto', 'Baritone'] },

  // Music - Hard
  { interest: 'Music', difficulty: 'hard', question: 'Which album stayed on the Billboard 200 chart the longest?', correctAnswer: 'The Dark Side of the Moon by Pink Floyd', wrongAnswers: ['Thriller by Michael Jackson', 'Rumours by Fleetwood Mac', '21 by Adele'] },
  { interest: 'Music', difficulty: 'hard', question: 'What is the birth name of Lady Gaga?', correctAnswer: 'Stefani Germanotta', wrongAnswers: ['Stephanie Geraldo', 'Sofia Germaine', 'Stella Giordano'] },
  { interest: 'Music', difficulty: 'hard', question: 'Which instrument has 47 strings and 7 pedals?', correctAnswer: 'Concert harp', wrongAnswers: ['Grand piano', 'Harpsichord', 'Pipe organ'] },
  { interest: 'Music', difficulty: 'hard', question: 'What scale is used in traditional Indian classical music?', correctAnswer: 'Raga', wrongAnswers: ['Pentatonic', 'Chromatic', 'Modal'] },
  { interest: 'Music', difficulty: 'hard', question: 'Which composer wrote "The Four Seasons"?', correctAnswer: 'Antonio Vivaldi', wrongAnswers: ['Johann Sebastian Bach', 'Wolfgang Mozart', 'Franz Schubert'] },

  // Gaming - Easy
  { interest: 'Gaming', difficulty: 'easy', question: 'What color is Sonic the Hedgehog?', correctAnswer: 'Blue', wrongAnswers: ['Red', 'Green', 'Yellow'] },
  { interest: 'Gaming', difficulty: 'easy', question: 'What is the name of the main character in The Legend of Zelda?', correctAnswer: 'Link', wrongAnswers: ['Zelda', 'Ganon', 'Mario'] },
  { interest: 'Gaming', difficulty: 'easy', question: 'What game features characters like Pikachu?', correctAnswer: 'Pokémon', wrongAnswers: ['Digimon', 'Monster Hunter', 'Yo-kai Watch'] },
  { interest: 'Gaming', difficulty: 'easy', question: 'What company makes the PlayStation?', correctAnswer: 'Sony', wrongAnswers: ['Microsoft', 'Nintendo', 'Sega'] },
  { interest: 'Gaming', difficulty: 'easy', question: 'What is the best-selling video game of all time?', correctAnswer: 'Minecraft', wrongAnswers: ['GTA V', 'Tetris', 'Fortnite'] },

  // Gaming - Medium
  { interest: 'Gaming', difficulty: 'medium', question: 'What year was the first Super Mario Bros game released?', correctAnswer: '1985', wrongAnswers: ['1983', '1987', '1990'] },
  { interest: 'Gaming', difficulty: 'medium', question: 'Which game engine is used for Fortnite?', correctAnswer: 'Unreal Engine', wrongAnswers: ['Unity', 'CryEngine', 'Source Engine'] },
  { interest: 'Gaming', difficulty: 'medium', question: 'What is the maximum level in original Pac-Man?', correctAnswer: '256', wrongAnswers: ['100', '200', '500'] },
  { interest: 'Gaming', difficulty: 'medium', question: 'Which game popularized the battle royale genre?', correctAnswer: 'PlayerUnknown\'s Battlegrounds', wrongAnswers: ['Fortnite', 'Apex Legends', 'Call of Duty Warzone'] },
  { interest: 'Gaming', difficulty: 'medium', question: 'What is the name of the currency in World of Warcraft?', correctAnswer: 'Gold', wrongAnswers: ['Credits', 'Coins', 'Gil'] },

  // Gaming - Hard
  { interest: 'Gaming', difficulty: 'hard', question: 'Which game holds the record for the longest development time?', correctAnswer: 'Duke Nukem Forever', wrongAnswers: ['Half-Life 3', 'Cyberpunk 2077', 'Team Fortress 2'] },
  { interest: 'Gaming', difficulty: 'hard', question: 'What is the Konami Code?', correctAnswer: 'Up Up Down Down Left Right Left Right B A', wrongAnswers: ['Down Down Up Up Right Left Right Left A B', 'Left Right Left Right Up Down Up Down A B', 'A B A B Up Down Left Right Start'] },
  { interest: 'Gaming', difficulty: 'hard', question: 'Which FromSoftware game came before Dark Souls?', correctAnswer: 'Demon\'s Souls', wrongAnswers: ['Bloodborne', 'Sekiro', 'Elden Ring'] },
  { interest: 'Gaming', difficulty: 'hard', question: 'What is the highest rank in CS:GO competitive?', correctAnswer: 'Global Elite', wrongAnswers: ['Supreme Master', 'Legendary Eagle Master', 'Grand Master'] },
  { interest: 'Gaming', difficulty: 'hard', question: 'Which game was originally called "Cave Game"?', correctAnswer: 'Minecraft', wrongAnswers: ['Terraria', 'Starbound', 'Don\'t Starve'] },

  // Art - Easy
  { interest: 'Art', difficulty: 'easy', question: 'Who painted the Mona Lisa?', correctAnswer: 'Leonardo da Vinci', wrongAnswers: ['Pablo Picasso', 'Vincent van Gogh', 'Michelangelo'] },
  { interest: 'Art', difficulty: 'easy', question: 'What primary color is missing: Red, Blue, ___?', correctAnswer: 'Yellow', wrongAnswers: ['Green', 'Orange', 'Purple'] },
  { interest: 'Art', difficulty: 'easy', question: 'Which artist cut off his own ear?', correctAnswer: 'Vincent van Gogh', wrongAnswers: ['Pablo Picasso', 'Salvador Dalí', 'Claude Monet'] },
  { interest: 'Art', difficulty: 'easy', question: 'What is a sculpture made from?', correctAnswer: 'Various materials like stone, metal, or clay', wrongAnswers: ['Only marble', 'Only wood', 'Only bronze'] },
  { interest: 'Art', difficulty: 'easy', question: 'What are the three primary colors?', correctAnswer: 'Red, Blue, Yellow', wrongAnswers: ['Red, Green, Blue', 'Yellow, Green, Purple', 'Orange, Purple, Green'] },

  // Art - Medium
  { interest: 'Art', difficulty: 'medium', question: 'Which art movement did Salvador Dalí belong to?', correctAnswer: 'Surrealism', wrongAnswers: ['Cubism', 'Impressionism', 'Expressionism'] },
  { interest: 'Art', difficulty: 'medium', question: 'Where is the Sistine Chapel located?', correctAnswer: 'Vatican City', wrongAnswers: ['Rome', 'Florence', 'Venice'] },
  { interest: 'Art', difficulty: 'medium', question: 'What technique uses small dots of color?', correctAnswer: 'Pointillism', wrongAnswers: ['Impressionism', 'Cubism', 'Abstract'] },
  { interest: 'Art', difficulty: 'medium', question: 'Who painted "The Starry Night"?', correctAnswer: 'Vincent van Gogh', wrongAnswers: ['Claude Monet', 'Paul Gauguin', 'Edvard Munch'] },
  { interest: 'Art', difficulty: 'medium', question: 'What is the art of Japanese paper folding called?', correctAnswer: 'Origami', wrongAnswers: ['Ikebana', 'Ukiyo-e', 'Sumi-e'] },

  // Art - Hard
  { interest: 'Art', difficulty: 'hard', question: 'Which museum houses "The Birth of Venus"?', correctAnswer: 'Uffizi Gallery', wrongAnswers: ['Louvre', 'Prado', 'Vatican Museums'] },
  { interest: 'Art', difficulty: 'hard', question: 'What is the technique of scratching through a surface layer?', correctAnswer: 'Sgraffito', wrongAnswers: ['Impasto', 'Glazing', 'Scumbling'] },
  { interest: 'Art', difficulty: 'hard', question: 'Who painted "The Persistence of Memory" with melting clocks?', correctAnswer: 'Salvador Dalí', wrongAnswers: ['René Magritte', 'Max Ernst', 'Joan Miró'] },
  { interest: 'Art', difficulty: 'hard', question: 'What is the art movement that emphasized geometric shapes?', correctAnswer: 'Cubism', wrongAnswers: ['Futurism', 'Constructivism', 'Suprematism'] },
  { interest: 'Art', difficulty: 'hard', question: 'Which artist founded the Blue Rider movement?', correctAnswer: 'Wassily Kandinsky', wrongAnswers: ['Paul Klee', 'Franz Marc', 'August Macke'] },

  // Books - Easy
  { interest: 'Literature', difficulty: 'easy', question: 'Who wrote "Harry Potter"?', correctAnswer: 'J.K. Rowling', wrongAnswers: ['J.R.R. Tolkien', 'C.S. Lewis', 'George R.R. Martin'] },
  { interest: 'Literature', difficulty: 'easy', question: 'What is the first book of the Bible?', correctAnswer: 'Genesis', wrongAnswers: ['Exodus', 'Leviticus', 'Matthew'] },
  { interest: 'Literature', difficulty: 'easy', question: 'Who wrote "Romeo and Juliet"?', correctAnswer: 'William Shakespeare', wrongAnswers: ['Charles Dickens', 'Jane Austen', 'Oscar Wilde'] },
  { interest: 'Literature', difficulty: 'easy', question: 'What type of animal is Winnie the Pooh?', correctAnswer: 'Bear', wrongAnswers: ['Pig', 'Tiger', 'Rabbit'] },
  { interest: 'Literature', difficulty: 'easy', question: 'Who wrote "The Cat in the Hat"?', correctAnswer: 'Dr. Seuss', wrongAnswers: ['Roald Dahl', 'Maurice Sendak', 'Eric Carle'] },

  // Books - Medium
  { interest: 'Literature', difficulty: 'medium', question: 'What is the best-selling book of all time (excluding religious texts)?', correctAnswer: 'Don Quixote', wrongAnswers: ['A Tale of Two Cities', 'The Lord of the Rings', 'Harry Potter series'] },
  { interest: 'Literature', difficulty: 'medium', question: 'Who wrote "1984"?', correctAnswer: 'George Orwell', wrongAnswers: ['Aldous Huxley', 'Ray Bradbury', 'Kurt Vonnegut'] },
  { interest: 'Literature', difficulty: 'medium', question: 'What is the name of the three Brontë sisters?', correctAnswer: 'Charlotte, Emily, and Anne', wrongAnswers: ['Jane, Mary, and Elizabeth', 'Alice, Margaret, and Victoria', 'Catherine, Isabella, and Eleanor'] },
  { interest: 'Literature', difficulty: 'medium', question: 'Which Shakespeare play features the quote "To be or not to be"?', correctAnswer: 'Hamlet', wrongAnswers: ['Macbeth', 'Othello', 'King Lear'] },
  { interest: 'Literature', difficulty: 'medium', question: 'What is the pen name of Charles Lutwidge Dodgson?', correctAnswer: 'Lewis Carroll', wrongAnswers: ['Mark Twain', 'George Eliot', 'George Sand'] },

  // Books - Hard
  { interest: 'Literature', difficulty: 'hard', question: 'Which novel begins with "Call me Ishmael"?', correctAnswer: 'Moby-Dick', wrongAnswers: ['The Old Man and the Sea', 'Twenty Thousand Leagues Under the Sea', 'Treasure Island'] },
  { interest: 'Literature', difficulty: 'hard', question: 'Who wrote "One Hundred Years of Solitude"?', correctAnswer: 'Gabriel García Márquez', wrongAnswers: ['Jorge Luis Borges', 'Pablo Neruda', 'Octavio Paz'] },
  { interest: 'Literature', difficulty: 'hard', question: 'What is the longest novel ever written?', correctAnswer: 'In Search of Lost Time by Marcel Proust', wrongAnswers: ['War and Peace by Leo Tolstoy', 'Clarissa by Samuel Richardson', 'Atlas Shrugged by Ayn Rand'] },
  { interest: 'Literature', difficulty: 'hard', question: 'Which book won the first Pulitzer Prize for Fiction?', correctAnswer: 'His Family by Ernest Poole', wrongAnswers: ['The Magnificent Ambersons', 'One of Ours', 'The Age of Innocence'] },
  { interest: 'Literature', difficulty: 'hard', question: 'Who wrote under the pseudonym "Currer Bell"?', correctAnswer: 'Charlotte Brontë', wrongAnswers: ['Emily Brontë', 'Anne Brontë', 'George Eliot'] },

  // Travel - Easy
  { interest: 'Travel', difficulty: 'easy', question: 'What is the capital of France?', correctAnswer: 'Paris', wrongAnswers: ['London', 'Berlin', 'Rome'] },
  { interest: 'Travel', difficulty: 'easy', question: 'Which country is home to the kangaroo?', correctAnswer: 'Australia', wrongAnswers: ['New Zealand', 'South Africa', 'Brazil'] },
  { interest: 'Travel', difficulty: 'easy', question: 'What is the tallest mountain in the world?', correctAnswer: 'Mount Everest', wrongAnswers: ['K2', 'Kilimanjaro', 'Mont Blanc'] },
  { interest: 'Travel', difficulty: 'easy', question: 'Which city is known as the Big Apple?', correctAnswer: 'New York City', wrongAnswers: ['Los Angeles', 'Chicago', 'Boston'] },
  { interest: 'Travel', difficulty: 'easy', question: 'What ocean is between America and Europe?', correctAnswer: 'Atlantic Ocean', wrongAnswers: ['Pacific Ocean', 'Indian Ocean', 'Arctic Ocean'] },

  // Travel - Medium
  { interest: 'Travel', difficulty: 'medium', question: 'What is the smallest country in the world?', correctAnswer: 'Vatican City', wrongAnswers: ['Monaco', 'San Marino', 'Liechtenstein'] },
  { interest: 'Travel', difficulty: 'medium', question: 'Which country has the most time zones?', correctAnswer: 'France', wrongAnswers: ['Russia', 'United States', 'China'] },
  { interest: 'Travel', difficulty: 'medium', question: 'What is the longest river in the world?', correctAnswer: 'Nile River', wrongAnswers: ['Amazon River', 'Yangtze River', 'Mississippi River'] },
  { interest: 'Travel', difficulty: 'medium', question: 'Which city is built on more than 100 islands?', correctAnswer: 'Venice', wrongAnswers: ['Amsterdam', 'Stockholm', 'Copenhagen'] },
  { interest: 'Travel', difficulty: 'medium', question: 'What is the highest waterfall in the world?', correctAnswer: 'Angel Falls', wrongAnswers: ['Niagara Falls', 'Victoria Falls', 'Iguazu Falls'] },

  // Travel - Hard
  { interest: 'Travel', difficulty: 'hard', question: 'Which country has the most UNESCO World Heritage Sites?', correctAnswer: 'Italy', wrongAnswers: ['China', 'Spain', 'France'] },
  { interest: 'Travel', difficulty: 'hard', question: 'What is the only sea without any coastline?', correctAnswer: 'Sargasso Sea', wrongAnswers: ['Dead Sea', 'Caspian Sea', 'Aral Sea'] },
  { interest: 'Travel', difficulty: 'hard', question: 'Which country is completely surrounded by South Africa?', correctAnswer: 'Lesotho', wrongAnswers: ['Swaziland', 'Botswana', 'Zimbabwe'] },
  { interest: 'Travel', difficulty: 'hard', question: 'What is the most visited tourist attraction in the world?', correctAnswer: 'The Forbidden City', wrongAnswers: ['Eiffel Tower', 'Taj Mahal', 'Great Wall of China'] },
  { interest: 'Travel', difficulty: 'hard', question: 'Which capital city is located at the highest altitude?', correctAnswer: 'La Paz', wrongAnswers: ['Quito', 'Bogotá', 'Addis Ababa'] },

  // Philosophy - Easy
  { interest: 'Philosophy', difficulty: 'easy', question: 'Who said "I think, therefore I am"?', correctAnswer: 'René Descartes', wrongAnswers: ['Plato', 'Aristotle', 'Socrates'] },
  { interest: 'Philosophy', difficulty: 'easy', question: 'What does ethics study?', correctAnswer: 'Right and wrong behavior', wrongAnswers: ['The nature of beauty', 'Knowledge and truth', 'Politics and government'] },
  { interest: 'Philosophy', difficulty: 'easy', question: 'Who was Plato\'s teacher?', correctAnswer: 'Socrates', wrongAnswers: ['Aristotle', 'Pythagoras', 'Heraclitus'] },
  { interest: 'Philosophy', difficulty: 'easy', question: 'What is the study of knowledge called?', correctAnswer: 'Epistemology', wrongAnswers: ['Metaphysics', 'Ethics', 'Logic'] },
  { interest: 'Philosophy', difficulty: 'easy', question: 'Which philosopher taught Alexander the Great?', correctAnswer: 'Aristotle', wrongAnswers: ['Plato', 'Socrates', 'Diogenes'] },

  // Philosophy - Medium
  { interest: 'Philosophy', difficulty: 'medium', question: 'What is Occam\'s Razor?', correctAnswer: 'The simplest explanation is usually correct', wrongAnswers: ['Knowledge comes from experience', 'All is one', 'Existence precedes essence'] },
  { interest: 'Philosophy', difficulty: 'medium', question: 'Who wrote "The Republic"?', correctAnswer: 'Plato', wrongAnswers: ['Aristotle', 'Socrates', 'Cicero'] },
  { interest: 'Philosophy', difficulty: 'medium', question: 'What is the philosophy of Stoicism about?', correctAnswer: 'Accepting what you cannot control', wrongAnswers: ['Seeking pleasure', 'Doubting everything', 'Following natural law'] },
  { interest: 'Philosophy', difficulty: 'medium', question: 'Who coined the term "the will to power"?', correctAnswer: 'Friedrich Nietzsche', wrongAnswers: ['Arthur Schopenhauer', 'Søren Kierkegaard', 'Jean-Paul Sartre'] },
  { interest: 'Philosophy', difficulty: 'medium', question: 'What is dualism in philosophy?', correctAnswer: 'Mind and body are separate', wrongAnswers: ['Everything is material', 'Everything is mental', 'Nothing exists'] },

  // Philosophy - Hard
  { interest: 'Philosophy', difficulty: 'hard', question: 'What is Kant\'s categorical imperative?', correctAnswer: 'Act only according to universal maxims', wrongAnswers: ['The greatest good for the greatest number', 'Knowledge comes from experience', 'Existence precedes essence'] },
  { interest: 'Philosophy', difficulty: 'hard', question: 'Who wrote "Being and Time"?', correctAnswer: 'Martin Heidegger', wrongAnswers: ['Jean-Paul Sartre', 'Edmund Husserl', 'Maurice Merleau-Ponty'] },
  { interest: 'Philosophy', difficulty: 'hard', question: 'What is the main principle of utilitarianism?', correctAnswer: 'Greatest happiness for the greatest number', wrongAnswers: ['Act according to duty', 'Virtue is knowledge', 'Life is suffering'] },
  { interest: 'Philosophy', difficulty: 'hard', question: 'What is the philosophical zombie thought experiment about?', correctAnswer: 'Consciousness and physicalism', wrongAnswers: ['Free will', 'Personal identity', 'Moral responsibility'] },
  { interest: 'Philosophy', difficulty: 'hard', question: 'Who proposed the theory of logical positivism?', correctAnswer: 'Vienna Circle', wrongAnswers: ['Bertrand Russell', 'Ludwig Wittgenstein', 'Karl Popper'] },

  // Fitness - Easy
  { interest: 'Fitness', difficulty: 'easy', question: 'What does cardio exercise strengthen?', correctAnswer: 'Heart and lungs', wrongAnswers: ['Only muscles', 'Only bones', 'Only joints'] },
  { interest: 'Fitness', difficulty: 'easy', question: 'How many calories are in one pound of fat?', correctAnswer: '3,500', wrongAnswers: ['2,000', '5,000', '1,000'] },
  { interest: 'Fitness', difficulty: 'easy', question: 'What is the recommended daily water intake?', correctAnswer: '8 glasses', wrongAnswers: ['4 glasses', '12 glasses', '16 glasses'] },
  { interest: 'Fitness', difficulty: 'easy', question: 'What muscle group do push-ups work?', correctAnswer: 'Chest, shoulders, triceps', wrongAnswers: ['Only chest', 'Only arms', 'Only shoulders'] },
  { interest: 'Fitness', difficulty: 'easy', question: 'What is the best time to stretch?', correctAnswer: 'After warming up', wrongAnswers: ['Only before exercise', 'Only after exercise', 'Never'] },

  // Fitness - Medium
  { interest: 'Fitness', difficulty: 'medium', question: 'What is the ideal heart rate zone for fat burning?', correctAnswer: '60-70% of max heart rate', wrongAnswers: ['40-50%', '80-90%', '95-100%'] },
  { interest: 'Fitness', difficulty: 'medium', question: 'How long should you rest between strength training sets?', correctAnswer: '30-90 seconds', wrongAnswers: ['5-10 seconds', '5-10 minutes', '15-20 minutes'] },
  { interest: 'Fitness', difficulty: 'medium', question: 'What is progressive overload?', correctAnswer: 'Gradually increasing workout difficulty', wrongAnswers: ['Doing the same workout daily', 'Exercising until exhaustion', 'Alternating rest and exercise days'] },
  { interest: 'Fitness', difficulty: 'medium', question: 'What is VO2 max?', correctAnswer: 'Maximum oxygen uptake', wrongAnswers: ['Maximum heart rate', 'Maximum weight capacity', 'Maximum workout duration'] },
  { interest: 'Fitness', difficulty: 'medium', question: 'What is the principle of muscle confusion?', correctAnswer: 'Varying workouts to prevent adaptation', wrongAnswers: ['Working out until confused', 'Random exercise selection', 'Exercising different muscles daily'] },

  // Fitness - Hard
  { interest: 'Fitness', difficulty: 'hard', question: 'What is the Karvonen formula used for?', correctAnswer: 'Calculating target heart rate', wrongAnswers: ['Calculating BMI', 'Measuring muscle mass', 'Determining calorie needs'] },
  { interest: 'Fitness', difficulty: 'hard', question: 'What is periodization in training?', correctAnswer: 'Systematic planning of athletic training', wrongAnswers: ['Training at specific times of day', 'Monthly workout schedules', 'Annual fitness goals'] },
  { interest: 'Fitness', difficulty: 'hard', question: 'What is the recommended protein intake for muscle building?', correctAnswer: '1.6-2.2g per kg of body weight', wrongAnswers: ['0.5-1g per kg', '3-4g per kg', '5-6g per kg'] },
  { interest: 'Fitness', difficulty: 'hard', question: 'What is the concentric phase of a lift?', correctAnswer: 'Muscle shortening phase', wrongAnswers: ['Muscle lengthening phase', 'Rest phase', 'Stretching phase'] },
  { interest: 'Fitness', difficulty: 'hard', question: 'What is EPOC in fitness?', correctAnswer: 'Excess Post-exercise Oxygen Consumption', wrongAnswers: ['Exercise Performance Optimization Cycle', 'Enhanced Physical Output Capacity', 'Elevated Protein Output Control'] },
];

/**
 * Seed the database with sample trivia questions
 * Run this after database migration
 */
export async function seedTriviaQuestions(): Promise<void> {
  try {
    console.log('Starting trivia questions seeding...');
    let insertedCount = 0;

    for (const questionData of sampleQuestions) {
      try {
        await storage.createTriviaQuestion({
          ...questionData,
          isActive: questionData.isActive ?? true
        });
        insertedCount++;
      } catch (error) {
        console.error(`Error inserting question: "${questionData.question}"`, error);
      }
    }

    console.log(`Successfully seeded ${insertedCount} out of ${sampleQuestions.length} trivia questions!`);
  } catch (error) {
    console.error('Error seeding trivia questions:', error);
    throw error;
  }
}

/**
 * Check if questions exist and seed if empty
 * Safe to call on every server startup
 */
export async function seedTriviaQuestionsIfEmpty(): Promise<void> {
  try {
    console.log('🔍 Checking trivia question database...');
    console.log('   Database URL configured:', !!process.env.DATABASE_URL);
    console.log('   Environment:', process.env.NODE_ENV);

    const { total } = await storage.getTriviaQuestions({
      page: 1,
      limit: 1
    });

    if (total === 0) {
      console.log('📝 No trivia questions found in database. Seeding 222 questions...');
      const startTime = Date.now();
      await seedTriviaQuestions();
      const duration = Date.now() - startTime;
      console.log(`✅ Seeding complete! (${duration}ms)`);
    } else {
      console.log(`✅ Found ${total} trivia questions in database. Skipping seeding.`);
    }
  } catch (error: any) {
    console.error('❌ ERROR in seedTriviaQuestionsIfEmpty:');
    console.error('   Error type:', error?.constructor?.name);
    console.error('   Error message:', error?.message);
    console.error('   Full error:', error);
    throw error;
  }
}
