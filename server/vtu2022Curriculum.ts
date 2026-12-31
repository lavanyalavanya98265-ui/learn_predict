import type Database from 'better-sqlite3';
import type { RecalculationResult } from './db.ts';

export interface VtuTopicDef {
  unit: number;
  name: string;
  desc: string;
}

export interface VtuCourseDef {
  code: string;
  name: string;
  sem: number;
  credits: number;
  category: 'Core' | 'Professional Elective' | 'Open Elective' | 'Lab' | 'Project';
  type: 'Theory' | 'Practical' | 'Lab' | 'Project' | 'Elective';
  topics: VtuTopicDef[];
  reviewNote?: string;
}

// Official VTU 2022 1st & 2nd Semester — CSE & Allied Stream (CSE, AIML, AIDS, ISE)
const CSE_STREAM_SEM1_2: VtuCourseDef[] = [
  {
    code: 'BMATS101',
    name: 'Mathematics-I for CSE Stream',
    sem: 1,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Calculus (Polar Curves & Curvature)', desc: 'Polar coordinates, angle between radius vector and tangent, pedal equations, and radius of curvature.' },
      { unit: 2, name: 'Series Expansion and Partial Differentiation', desc: 'Taylor and Maclaurin series, indeterminate forms, partial derivatives, Jacobians, and maxima/minima.' },
      { unit: 3, name: 'Ordinary Differential Equations of First Order', desc: 'Linear, Bernoulli, exact differential equations, and orthogonal trajectories.' },
      { unit: 4, name: 'Modular Arithmetic', desc: 'Congruences, linear congruences, Chinese Remainder Theorem, and Fermat little theorem.' },
      { unit: 5, name: 'Linear Algebra', desc: 'Rank of matrices, echelon form, consistency of linear systems, eigenvalues and eigenvectors.' },
    ],
  },
  {
    code: 'BPHYS102',
    name: 'Applied Physics for CSE Stream',
    sem: 1,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Laser and Optical Fibers', desc: 'Einstein coefficients, semiconductor lasers, numerical aperture, attenuation, and fiber optic networking.' },
      { unit: 2, name: 'Quantum Mechanics', desc: 'de Broglie waves, Heisenberg uncertainty principle, and time-independent Schrodinger wave equation.' },
      { unit: 3, name: 'Quantum Computing', desc: 'Qubits, Bloch sphere, superposition, entanglement, and basic quantum logic gates.' },
      { unit: 4, name: 'Electrical Properties of Metals and Semiconductors', desc: 'Fermi energy, quantum free electron theory, Hall effect, and carrier concentration.' },
      { unit: 5, name: 'Physics of Animation and Radiometry', desc: 'Motion physics, timing, radiometric quantities, and optical rendering principles.' },
    ],
  },
  {
    code: 'BPOPS103',
    name: 'Principles of Programming Using C',
    sem: 1,
    credits: 3,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Introduction to C', desc: 'Algorithms, flowcharts, structure of a C program, variables, constants, and formatted I/O.' },
      { unit: 2, name: 'Operators, Control Statements and Looping', desc: 'Operators, typecasting, branching (if-else, switch), and iterative loops.' },
      { unit: 3, name: 'Functions and Arrays', desc: 'User-defined functions, recursion, storage classes, 1D/2D arrays, and searching/sorting.' },
      { unit: 4, name: 'Strings and Pointers', desc: 'String manipulation functions, pointer arithmetic, call by reference, and dynamic memory.' },
      { unit: 5, name: 'Structures, Unions and File Handling', desc: 'User-defined structures, unions, enumerated types, and sequential/random file I/O.' },
    ],
  },
  {
    code: 'BESCK104C',
    name: 'Introduction to Electronics Engineering',
    sem: 1,
    credits: 3,
    category: 'Professional Elective',
    type: 'Elective',
    reviewNote: 'VTU 2022 ESC basket (BESCK104A–E); BESCK104C mapped as representative Engineering Science elective pending department selection confirmation.',
    topics: [
      { unit: 1, name: 'Power Supplies & Semiconductor Diodes', desc: 'Rectifiers, Zener voltage regulators, and diode switching circuits.' },
      { unit: 2, name: 'BJT, MOSFET and Operational Amplifiers', desc: 'Transistor biasing, MOSFET characteristics, and ideal op-amp configurations.' },
      { unit: 3, name: 'Boolean Algebra and Digital Logic', desc: 'Number systems, logic gates, combinational circuits, and flip-flops.' },
    ],
  },
  {
    code: 'BENGK106',
    name: 'Communicative English',
    sem: 1,
    credits: 1,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Introduction to Phonetics and Communication', desc: 'Barriers to communication, interpersonal skills, and pronunciation.' },
      { unit: 2, name: 'Grammar and Vocabulary Building', desc: 'Tenses, prepositions, sentence structures, and technical vocabulary.' },
      { unit: 3, name: 'Oral Presentation and Listening Skills', desc: 'Active listening, group discussions, and structured presentations.' },
    ],
  },
  {
    code: 'BICOK107',
    name: 'Indian Constitution',
    sem: 1,
    credits: 1,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Evolution and Salient Features of Constitution', desc: 'Making of the Constitution, Preamble, and Fundamental Rights.' },
      { unit: 2, name: 'Union and State Executive & Legislature', desc: 'Parliament, President, Prime Minister, State Legislature, and Judiciary.' },
      { unit: 3, name: 'Constitutional Amendments & Electoral System', desc: 'Directive Principles, Emergency provisions, and Election Commission.' },
    ],
  },
  {
    code: 'BIDTK158',
    name: 'Innovation and Design Thinking',
    sem: 1,
    credits: 1,
    category: 'Core',
    type: 'Practical',
    topics: [
      { unit: 1, name: 'Empathize and Define User Needs', desc: 'Design thinking mindset, observation, and problem statement framing.' },
      { unit: 2, name: 'Ideation and Rapid Prototyping', desc: 'Brainstorming techniques, sketching, and low-fidelity prototypes.' },
      { unit: 3, name: 'Testing and Value Proposition', desc: 'Iterative feedback loops, validation, and innovation pitching.' },
    ],
  },
  {
    code: 'BMATS201',
    name: 'Mathematics-II for CSE Stream',
    sem: 2,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Integral Calculus', desc: 'Double and triple integrals, change of order, polar coordinates, Beta and Gamma functions.' },
      { unit: 2, name: 'Vector Calculus', desc: 'Gradient, divergence, curl, line/surface/volume integrals, Green, Stokes and Gauss theorems.' },
      { unit: 3, name: 'Vector Spaces and Linear Transformations', desc: 'Linear independence, basis, dimension, rank-nullity, and inner product spaces.' },
      { unit: 4, name: 'Numerical Methods-I', desc: 'Solution of algebraic/transcendental equations, finite differences, and interpolation.' },
      { unit: 5, name: 'Numerical Methods-II', desc: 'Numerical integration and numerical solutions of first-order ODEs.' },
    ],
  },
  {
    code: 'BCHES202',
    name: 'Applied Chemistry for CSE Stream',
    sem: 2,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Functional Materials for Memory and Display Systems', desc: 'Organic semiconductors, ReRAM, liquid crystals, LEDs, OLEDs, and QLEDs.' },
      { unit: 2, name: 'Quantum Materials and Polymers', desc: 'Quantum dots, Cd-Se synthesis, polymer molecular weight, and conducting polymers.' },
      { unit: 3, name: 'Energy Conversion and Storage Devices', desc: 'Electrochemical cells, Lithium-ion batteries, fuel cells, and photovoltaic cells.' },
      { unit: 4, name: 'Corrosion Science and E-Waste Management', desc: 'Electrochemical corrosion, prevention methods, and sustainable e-waste recycling.' },
      { unit: 5, name: 'Sensors and Electroanalytical Techniques', desc: 'Potentiometry, conductometry, optical sensors, and electrochemical biosensors.' },
    ],
  },
  {
    code: 'BCEDK203',
    name: 'Computer-Aided Engineering Drawing',
    sem: 2,
    credits: 3,
    category: 'Core',
    type: 'Practical',
    topics: [
      { unit: 1, name: 'Introduction and Projections of Points, Lines and Planes', desc: 'BIS conventions, CAD coordinate systems, and orthographic projections.' },
      { unit: 2, name: 'Orthographic Projections of Solids', desc: 'Prisms, pyramids, cylinders, cones, cubes, and tetrahedrons in inclined positions.' },
      { unit: 3, name: 'Isometric Projections and Development of Surfaces', desc: 'Isometric scale, combined solids, and lateral surface development.' },
    ],
  },
  {
    code: 'BPLCK205B',
    name: 'Introduction to Python Programming',
    sem: 2,
    credits: 3,
    category: 'Professional Elective',
    type: 'Elective',
    reviewNote: 'VTU 2022 PLC basket (BPLCK205A–D); BPLCK205B mapped as Python PLC choice pending department confirmation.',
    topics: [
      { unit: 1, name: 'Python Basics, Flow Control and Functions', desc: 'Expressions, conditionals, loops, and exception handling.' },
      { unit: 2, name: 'Lists, Dictionaries and String Manipulation', desc: 'Mutable/immutable collections, slicing, and structured data.' },
      { unit: 3, name: 'Files, Regular Expressions and OOP in Python', desc: 'Pattern matching, file paths, classes, objects, and inheritance.' },
    ],
  },
  {
    code: 'BPWSK206',
    name: 'Professional Writing Skills in English',
    sem: 2,
    credits: 1,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Technical Reading and Comprehension', desc: 'Reading strategies, summarizing, and technical précis writing.' },
      { unit: 2, name: 'Business Correspondence and Reports', desc: 'Formal emails, memos, proposals, and technical project reports.' },
      { unit: 3, name: 'Employment Communication Skills', desc: 'Resume drafting, cover letters, and interview communication.' },
    ],
  },
  {
    code: 'BKSKK207',
    name: 'Samskrutika Kannada',
    sem: 2,
    credits: 1,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Kannada Cultural Heritage and Literature', desc: 'Classical and modern Kannada prose and poetry selections.' },
      { unit: 2, name: 'Scientific and Technical Discourse in Kannada', desc: 'Engineering essays and regional literary traditions.' },
      { unit: 3, name: 'Applied Language Expression', desc: 'Formal composition and comprehension exercises.' },
    ],
  },
  {
    code: 'BSFHK258',
    name: 'Scientific Foundations of Health',
    sem: 2,
    credits: 1,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Good Health and Balanced Nutrition', desc: 'Determinants of health, macro/micronutrients, and metabolic wellness.' },
      { unit: 2, name: 'Lifestyle Management and Stress Mitigation', desc: 'Sleep hygiene, physical fitness, mental well-being, and ergonomics.' },
      { unit: 3, name: 'Preventive Health and Addiction Awareness', desc: 'Communicable/non-communicable disease prevention and behavioral health.' },
    ],
  },
];

// Official VTU 2022 1st & 2nd Semester — EEE/ECE Allied Stream (ECE, ICE/EI)
const ECE_STREAM_SEM1_2: VtuCourseDef[] = [
  {
    code: 'BMATE101',
    name: 'Mathematics-I for EEE/ECE Stream',
    sem: 1,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Calculus (Polar Curves & Curvature)', desc: 'Polar coordinates, pedal equations, curvature, and evolutes.' },
      { unit: 2, name: 'Series Expansion and Partial Differentiation', desc: 'Taylor/Maclaurin series, Jacobians, and maxima/minima.' },
      { unit: 3, name: 'Ordinary Differential Equations of First Order', desc: 'Linear, Bernoulli, exact ODEs, and electrical circuit applications.' },
      { unit: 4, name: 'Higher Order Linear Differential Equations', desc: 'Constant-coefficient ODEs, variation of parameters, and oscillations.' },
      { unit: 5, name: 'Linear Algebra', desc: 'Matrix rank, system of linear equations, eigenvalues and eigenvectors.' },
    ],
  },
  {
    code: 'BPHYE102',
    name: 'Applied Physics for EEE/ECE Stream',
    sem: 1,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Quantum Mechanics and Wave Matter', desc: 'Matter waves, uncertainty principle, and Schrodinger wave equation.' },
      { unit: 2, name: 'Electrical Conductivity in Metals & Semiconductors', desc: 'Fermi-Dirac statistics, drift/diffusion currents, and Hall effect.' },
      { unit: 3, name: 'Dielectric and Magnetic Materials', desc: 'Polarization mechanisms, Clausius-Mossotti equation, and hysteresis.' },
      { unit: 4, name: 'Lasers and Optical Fibers', desc: 'Optical resonators, acceptance angle, and fiber losses.' },
      { unit: 5, name: 'Superconductivity and Nanomaterials', desc: 'Meissner effect, BCS theory basics, and quantum confinement.' },
    ],
  },
  {
    code: 'BEEE103',
    name: 'Elements of Electrical Engineering',
    sem: 1,
    credits: 3,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'DC Circuits and Electromagnetism', desc: 'Ohm law, Kirchhoff laws, nodal/mesh analysis, and Faraday laws.' },
      { unit: 2, name: 'Single-Phase & Three-Phase AC Circuits', desc: 'Phasors, impedance, power factor, star/delta balanced networks.' },
      { unit: 3, name: 'Transformers, DC & Induction Machines', desc: 'EMF equations, losses, efficiency, and motor operating principles.' },
    ],
  },
  {
    code: 'BESCK104C',
    name: 'Introduction to Electronics Engineering',
    sem: 1,
    credits: 3,
    category: 'Professional Elective',
    type: 'Elective',
    reviewNote: 'VTU 2022 ESC basket (BESCK104A–E); BESCK104C mapped as representative ESC choice.',
    topics: [
      { unit: 1, name: 'Semiconductor Diodes and Rectifiers', desc: 'PN junction, half-wave/full-wave rectifiers, and Zener regulation.' },
      { unit: 2, name: 'Transistors and Operational Amplifiers', desc: 'BJT/MOSFET fundamentals and inverting/non-inverting op-amp stages.' },
      { unit: 3, name: 'Digital Electronics and Embedded Basics', desc: 'Combinational gates, flip-flops, and microcontroller interfacing.' },
    ],
  },
  {
    code: 'BETCK105H',
    name: 'Introduction to Internet of Things (IoT)',
    sem: 1,
    credits: 3,
    category: 'Professional Elective',
    type: 'Elective',
    reviewNote: 'VTU 2022 ETC basket (BETCK105A–J); BETCK105H mapped as representative ETC choice.',
    topics: [
      { unit: 1, name: 'IoT Architecture and Sensing Devices', desc: 'Sensors, actuators, smart objects, and IoT protocol stacks.' },
      { unit: 2, name: 'IoT Connectivity and Protocols', desc: 'IEEE 802.15.4, MQTT, CoAP, and LPWAN technologies.' },
      { unit: 3, name: 'IoT Data Processing and Cloud Applications', desc: 'Edge analytics, cloud telemetry, and smart automation use cases.' },
    ],
  },
  {
    code: 'BENGK106',
    name: 'Communicative English',
    sem: 1,
    credits: 1,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Phonetics and Listening Comprehension', desc: 'Articulation, stress, intonation, and active listening.' },
      { unit: 2, name: 'Grammar and Technical Vocabulary', desc: 'Sentence patterns, syntax, and functional English.' },
      { unit: 3, name: 'Oral Presentation Skills', desc: 'Structured speaking and collaborative discussions.' },
    ],
  },
  {
    code: 'BICOK107',
    name: 'Indian Constitution',
    sem: 1,
    credits: 1,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Constitutional Framework & Rights', desc: 'Preamble, Fundamental Rights, and Fundamental Duties.' },
      { unit: 2, name: 'Union, State Governance & Judiciary', desc: 'Executive, Parliament, Supreme Court, and High Courts.' },
      { unit: 3, name: 'Amendments and Electoral Provisions', desc: 'Constitutional bodies and amendment procedures.' },
    ],
  },
  {
    code: 'BIDTK158',
    name: 'Innovation and Design Thinking',
    sem: 1,
    credits: 1,
    category: 'Core',
    type: 'Practical',
    topics: [
      { unit: 1, name: 'Empathy & Problem Framing', desc: 'Stakeholder interviews and root-cause analysis.' },
      { unit: 2, name: 'Ideation & Low-Fidelity Prototyping', desc: 'Concept generation and rapid physical/digital mockups.' },
      { unit: 3, name: 'Validation & Pitching', desc: 'Usability testing and design iteration.' },
    ],
  },
  {
    code: 'BMATE201',
    name: 'Mathematics-II for EEE/ECE Stream',
    sem: 2,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Vector Calculus', desc: 'Vector differentiation, gradient, divergence, curl, and line/surface integrals.' },
      { unit: 2, name: 'Vector Spaces and Linear Transformations', desc: 'Subspaces, basis, orthogonality, and matrix transformations.' },
      { unit: 3, name: 'Laplace Transforms', desc: 'Transforms of standard functions, inverse Laplace, and ODE solutions.' },
      { unit: 4, name: 'Numerical Methods-I', desc: 'Root finding, finite differences, and polynomial interpolation.' },
      { unit: 5, name: 'Numerical Methods-II', desc: 'Numerical differentiation, integration, and ODE step methods.' },
    ],
  },
  {
    code: 'BCHEE202',
    name: 'Chemistry for EEE Stream',
    sem: 2,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Chemistry of Electronic and Conducting Materials', desc: 'Semiconductor doping, conducting polymers, and optical polymers.' },
      { unit: 2, name: 'Energy Conversion and Storage', desc: 'Primary/secondary batteries, Li-ion chemistry, and fuel cells.' },
      { unit: 3, name: 'Corrosion Science and Metal Finishing', desc: 'Electrochemical corrosion, electroplating, and anodizing.' },
      { unit: 4, name: 'Nanomaterials and Display Systems', desc: 'Nanostructure synthesis, graphene, and electro-optical displays.' },
      { unit: 5, name: 'Sensors and Instrumental Analysis', desc: 'Electrochemical sensors, UV-Vis spectroscopy, and conductometry.' },
    ],
  },
  {
    code: 'BCEDK203',
    name: 'Computer-Aided Engineering Drawing',
    sem: 2,
    credits: 3,
    category: 'Core',
    type: 'Practical',
    topics: [
      { unit: 1, name: 'Projections of Points, Lines and Planes', desc: 'CAD drafting standards and orthographic projections.' },
      { unit: 2, name: 'Orthographic Projections of Solids', desc: 'Regular prisms, pyramids, cylinders, and cones.' },
      { unit: 3, name: 'Isometric Projections and Surface Development', desc: 'Isometric views and lateral surface developments.' },
    ],
  },
  {
    code: 'BBEE103',
    name: 'Basic Electronics',
    sem: 2,
    credits: 3,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Diode Circuits and Voltage Regulation', desc: 'Rectifiers, filters, clippers, clampers, and Zener diodes.' },
      { unit: 2, name: 'BJT, FET and Op-Amp Fundamentals', desc: 'Amplifier biasing, small-signal models, and op-amp summers/integrators.' },
      { unit: 3, name: 'Digital Logic and Communication Basics', desc: 'Number systems, combinational gates, AM/FM modulation overview.' },
    ],
  },
  {
    code: 'BPLCK205B',
    name: 'Introduction to Python Programming',
    sem: 2,
    credits: 3,
    category: 'Professional Elective',
    type: 'Elective',
    reviewNote: 'VTU 2022 PLC basket (BPLCK205A–D); BPLCK205B mapped as Python PLC choice pending department confirmation.',
    topics: [
      { unit: 1, name: 'Python Syntax, Control Flow & Functions', desc: 'Data types, conditionals, loops, and modular functions.' },
      { unit: 2, name: 'Collections & String Processing', desc: 'Lists, tuples, dictionaries, and text parsing.' },
      { unit: 3, name: 'Files & Object-Oriented Programming', desc: 'File handling, regular expressions, and class hierarchies.' },
    ],
  },
  {
    code: 'BPWSK206',
    name: 'Professional Writing Skills in English',
    sem: 2,
    credits: 1,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Technical Reading & Summary Writing', desc: 'Comprehension and structured abstract drafting.' },
      { unit: 2, name: 'Formal Correspondence & Technical Reports', desc: 'Engineering documentation and proposal writing.' },
      { unit: 3, name: 'Career & Interview Communication', desc: 'CV design and professional communication.' },
    ],
  },
  {
    code: 'BSFHK258',
    name: 'Scientific Foundations of Health',
    sem: 2,
    credits: 1,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Nutrition & Health Foundations', desc: 'Dietary balance, fitness, and metabolic health.' },
      { unit: 2, name: 'Ergonomics & Stress Resilience', desc: 'Mental health, sleep quality, and workplace wellness.' },
      { unit: 3, name: 'Disease Prevention & Behavioral Wellness', desc: 'Preventive healthcare and healthy habits.' },
    ],
  },
];

// Official VTU 2022 Semesters 3–8 for CSE (BCS)
const CSE_SEM3_8: VtuCourseDef[] = [
  // Sem 3
  {
    code: 'BCS301',
    name: 'Mathematics for Computer Science',
    sem: 3,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Probability Distributions', desc: 'Random variables, Binomial, Poisson, Normal, and Exponential distributions.' },
      { unit: 2, name: 'Joint Probability Distribution and Markov Chains', desc: 'Marginal distributions, covariance, stochastic matrices, and Markov chains.' },
      { unit: 3, name: 'Statistical Inference I', desc: 'Sampling distributions, estimation, confidence intervals, and hypothesis testing.' },
      { unit: 4, name: 'Statistical Inference II', desc: 't-test, F-test, and Chi-square goodness-of-fit tests.' },
      { unit: 5, name: 'Design of Experiments and ANOVA', desc: 'One-way and two-way ANOVA, Latin square design.' },
    ],
  },
  {
    code: 'BCS302',
    name: 'Digital Design and Computer Organization',
    sem: 3,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Introduction to Digital Design', desc: 'Boolean algebra, Karnaugh maps, Quine-McCluskey minimization, and Verilog basics.' },
      { unit: 2, name: 'Combinational and Sequential Logic', desc: 'Adders, multiplexers, decoders, flip-flops, registers, and counters.' },
      { unit: 3, name: 'Basic Structure of Computers', desc: 'Functional units, instruction sequencing, addressing modes, and RISC vs CISC.' },
      { unit: 4, name: 'Input/Output Organization', desc: 'Interrupts, DMA, bus arbitration, and interface circuits.' },
      { unit: 5, name: 'Basic Processing Unit and Memory System', desc: 'Datapath, pipelining, cache mapping, and virtual memory.' },
    ],
  },
  {
    code: 'BCS303',
    name: 'Operating Systems',
    sem: 3,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Introduction to Operating Systems', desc: 'OS structures, system calls, kernel architectures, and virtual machines.' },
      { unit: 2, name: 'Process Management and CPU Scheduling', desc: 'Process states, IPC, multithreading, and scheduling algorithms.' },
      { unit: 3, name: 'Process Synchronization and Deadlocks', desc: 'Critical section, semaphores, monitors, deadlock prevention and Banker algorithm.' },
      { unit: 4, name: 'Memory Management', desc: 'Contiguous allocation, paging, segmentation, and page replacement algorithms.' },
      { unit: 5, name: 'File System Interface and Disk Management', desc: 'Directory structures, allocation methods, disk scheduling, and protection.' },
    ],
  },
  {
    code: 'BCS304',
    name: 'Data Structures and Applications',
    sem: 3,
    credits: 3,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Introduction to Data Structures & Stacks', desc: 'Arrays, pointers, dynamic memory allocation, and stack operations.' },
      { unit: 2, name: 'Stack Applications and Queues', desc: 'Infix-to-postfix conversion, recursion, circular queues, and deques.' },
      { unit: 3, name: 'Linked Lists', desc: 'Singly, doubly, and circular linked lists with polynomial applications.' },
      { unit: 4, name: 'Trees and Binary Search Trees', desc: 'Binary tree traversals, threaded trees, BSTs, and AVL balancing.' },
      { unit: 5, name: 'Graphs, Hashing and File Organizations', desc: 'BFS, DFS, collision resolution hashing, and indexed files.' },
    ],
  },
  {
    code: 'BCSL305',
    name: 'Data Structures Laboratory',
    sem: 3,
    credits: 1,
    category: 'Lab',
    type: 'Lab',
    topics: [
      { unit: 1, name: 'Linear Data Structures Implementation', desc: 'Array, stack, expression evaluation, and circular queue C programs.' },
      { unit: 2, name: 'Dynamic Linked Structures', desc: 'Singly and doubly linked list insertion, deletion, and traversal labs.' },
      { unit: 3, name: 'Trees, Graphs and Hashing Labs', desc: 'BST traversal, DFS/BFS reachability, and linear probing hash tables.' },
    ],
  },
  {
    code: 'BCS306A',
    name: 'Object Oriented Programming with Java',
    sem: 3,
    credits: 3,
    category: 'Professional Elective',
    type: 'Elective',
    reviewNote: 'VTU 2022 ESC/ETC/OOP basket (BCS306A Java / BCS306B C++); BCS306A Java selected as CSE default.',
    topics: [
      { unit: 1, name: 'Java Fundamentals, Classes and Inheritance', desc: 'JVM architecture, classes, constructors, overloading, and inheritance.' },
      { unit: 2, name: 'Packages, Interfaces and Exception Handling', desc: 'Polymorphism, custom exceptions, and interface contracts.' },
      { unit: 3, name: 'Multithreading, Generics and Collections', desc: 'Thread synchronization, lambda expressions, and collection framework.' },
    ],
  },
  {
    code: 'BSCK307',
    name: 'Social Connect and Responsibility',
    sem: 3,
    credits: 1,
    category: 'Core',
    type: 'Practical',
    topics: [
      { unit: 1, name: 'Plantation and Heritage Walk', desc: 'Community engagement and environmental stewardship.' },
      { unit: 2, name: 'Organic Farming and Waste Management', desc: 'Sustainable civic practices and field visits.' },
      { unit: 3, name: 'Water Conservation & Social Outreach', desc: 'Community documentation and impact reporting.' },
    ],
  },
  // Sem 4
  {
    code: 'BCS401',
    name: 'Analysis & Design of Algorithms',
    sem: 4,
    credits: 3,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Introduction and Asymptotic Analysis', desc: 'Algorithm efficiency, Big-O/Theta/Omega notations, and recurrence relations.' },
      { unit: 2, name: 'Brute Force and Divide-and-Conquer', desc: 'Merge sort, quick sort, binary search, and Strassen matrix multiplication.' },
      { unit: 3, name: 'Decrease-and-Conquer and Transform-and-Conquer', desc: 'Topological sorting, heapsort, balanced search trees, and Horner rule.' },
      { unit: 4, name: 'Dynamic Programming and Greedy Method', desc: 'Knapsack, Floyd-Warshall, Prim, Kruskal, Dijkstra, and Huffman trees.' },
      { unit: 5, name: 'Backtracking, Branch-and-Bound and NP-Completeness', desc: 'N-Queens, subset sum, TSP, and P/NP/NP-Complete classes.' },
    ],
  },
  {
    code: 'BCS402',
    name: 'Microcontrollers',
    sem: 4,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'ARM Embedded Systems Fundamentals', desc: 'RISC design philosophy, ARM processor architecture, registers, and CPSR.' },
      { unit: 2, name: 'ARM Instruction Set', desc: 'Data processing, branch, load-store, barrel shifter, and Thumb instructions.' },
      { unit: 3, name: 'C Compilers and Optimization', desc: 'Embedded C optimization, pointer aliasing, and memory interfacing.' },
      { unit: 4, name: 'Exception and Interrupt Handling', desc: 'Vector tables, FIQ/IRQ handling, and nested interrupt controllers.' },
      { unit: 5, name: 'Cache Memory and Embedded Peripherals', desc: 'Cache policies, MMU/MPU, timers, GPIO, and RTOS scheduling.' },
    ],
  },
  {
    code: 'BCS403',
    name: 'Database Management Systems',
    sem: 4,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Database Architecture and ER Modeling', desc: 'Three-schema architecture, entity-relationship and EER diagrams.' },
      { unit: 2, name: 'Relational Model, Relational Algebra and SQL', desc: 'Relational constraints, joins, aggregate SQL, and nested queries.' },
      { unit: 3, name: 'Advanced SQL and Database Normalization', desc: 'Triggers, views, functional dependencies, 1NF, 2NF, 3NF, and BCNF.' },
      { unit: 4, name: 'Transaction Processing and Concurrency Control', desc: 'ACID properties, conflict serializability, and recovery logs.' },
      { unit: 5, name: 'Locking Protocols and NoSQL Databases', desc: '2PL, timestamp ordering, and document/column/graph NoSQL stores.' },
    ],
  },
  {
    code: 'BCSL404',
    name: 'Analysis & Design of Algorithms Lab',
    sem: 4,
    credits: 1,
    category: 'Lab',
    type: 'Lab',
    topics: [
      { unit: 1, name: 'Greedy and Divide-and-Conquer Labs', desc: 'Empirical runtime analysis of Merge/Quick sort, Kruskal, and Prim.' },
      { unit: 2, name: 'Dynamic Programming Implementation', desc: 'All-pairs shortest paths, 0/1 knapsack, and transitive closure.' },
      { unit: 3, name: 'Backtracking and Subset Sum Labs', desc: 'N-Queens and state-space search benchmarks.' },
    ],
  },
  {
    code: 'BCS405A',
    name: 'Discrete Mathematical Structures',
    sem: 4,
    credits: 3,
    category: 'Professional Elective',
    type: 'Elective',
    reviewNote: 'VTU 2022 Sem 4 ESC/Math basket (BCS405A–D); BCS405A Discrete Mathematical Structures mapped as default.',
    topics: [
      { unit: 1, name: 'Propositional Logic and Quantifiers', desc: 'Logical equivalence, rules of inference, and proof techniques.' },
      { unit: 2, name: 'Counting, Permutations and Recurrence Relations', desc: 'Pigeonhole principle, generating functions, and linear recurrences.' },
      { unit: 3, name: 'Relations, Posets and Graph Theory', desc: 'Equivalence relations, Hasse diagrams, lattices, and Euler/Hamilton graphs.' },
    ],
  },
  // Sem 5
  {
    code: 'BCS501',
    name: 'Software Engineering & Project Management',
    sem: 5,
    credits: 3,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Software Process Models & Agile Development', desc: 'Waterfall, incremental, Scrum, XP, and process maturity.' },
      { unit: 2, name: 'Requirements Engineering & System Modeling', desc: 'SRS documentation, UML use-case, sequence, and architectural views.' },
      { unit: 3, name: 'Software Testing, Quality & Project Planning', desc: 'COCOMO estimation, unit/integration testing, risk management, and DevOps.' },
    ],
  },
  {
    code: 'BCS502',
    name: 'Computer Networks',
    sem: 5,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Data Communications & Physical Layer', desc: 'OSI/TCP-IP models, multiplexing, transmission media, and switching.' },
      { unit: 2, name: 'Data Link Layer & Medium Access Control', desc: 'Error detection/correction, HDLC, CSMA/CD, Ethernet, and VLANs.' },
      { unit: 3, name: 'Network Layer & Routing Algorithms', desc: 'IPv4/IPv6 addressing, subnetting, CIDR, OSPF, BGP, and SDN.' },
      { unit: 4, name: 'Transport Layer Protocols', desc: 'UDP, TCP connection management, flow control, and congestion control.' },
      { unit: 5, name: 'Application Layer & Network Simulation', desc: 'DNS, HTTP, SMTP, socket programming, and Packet Tracer labs.' },
    ],
  },
  {
    code: 'BCS503',
    name: 'Theory of Computation',
    sem: 5,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Finite Automata (DFA & NFA)', desc: 'Deterministic/non-deterministic finite automata and epsilon-closure.' },
      { unit: 2, name: 'Regular Expressions & Regular Languages', desc: 'Kleene theorem, pumping lemma, and closure properties.' },
      { unit: 3, name: 'Context-Free Grammars & Pushdown Automata', desc: 'Derivations, ambiguity, Chomsky Normal Form, and PDA equivalence.' },
      { unit: 4, name: 'Turing Machines & Computability', desc: 'Standard/multitape Turing machines, Church-Turing thesis, and decidability.' },
      { unit: 5, name: 'Undecidability and Complexity Classes', desc: 'Halting problem, reductions, Post correspondence problem, P and NP.' },
    ],
  },
  {
    code: 'BCSL504',
    name: 'Web Technology Laboratory',
    sem: 5,
    credits: 1,
    category: 'Lab',
    type: 'Lab',
    topics: [
      { unit: 1, name: 'Semantic HTML5, CSS3 & Responsive Design', desc: 'Flexbox, Grid layouts, and accessible UI styling.' },
      { unit: 2, name: 'Client-Side JavaScript & DOM Events', desc: 'Interactive validation, Fetch API, and asynchronous scripting.' },
      { unit: 3, name: 'Server-Side Scripting & Database Integration', desc: 'RESTful form handlers, JSON APIs, and SQL persistence.' },
    ],
  },
  {
    code: 'BRMK557',
    name: 'Research Methodology and IPR',
    sem: 5,
    credits: 2,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Research Problem Formulation & Literature Review', desc: 'Scientific inquiry, research design, and citation databases.' },
      { unit: 2, name: 'Technical Writing, Ethics & Plagiarism', desc: 'IEEE/LaTeX manuscript structure, peer review, and research integrity.' },
      { unit: 3, name: 'Intellectual Property Rights & Patents', desc: 'Patents, copyrights, trademarks, and filing procedures.' },
    ],
  },
  {
    code: 'BESK508',
    name: 'Environmental Studies',
    sem: 5,
    credits: 2,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Ecosystems, Biodiversity & Natural Resources', desc: 'Renewable/non-renewable resources and ecological conservation.' },
      { unit: 2, name: 'Environmental Pollution & Waste Engineering', desc: 'Air, water, solid waste treatment, and climate change mitigation.' },
      { unit: 3, name: 'Environmental Policy & Sustainability', desc: 'Environmental impact assessment and green engineering.' },
    ],
  },
  // Sem 6
  {
    code: 'BCS601',
    name: 'Cloud Computing (Open Stack / Google)',
    sem: 6,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Cloud Architecture & Service Models', desc: 'NIST cloud model, IaaS, PaaS, SaaS, and distributed scalability.' },
      { unit: 2, name: 'Virtualization, Containers & Orchestration', desc: 'Hypervisors, Docker containers, Kubernetes clusters, and OpenStack.' },
      { unit: 3, name: 'Cloud Storage, Security & Serverless', desc: 'Object storage, IAM policies, SLA governance, and cloud-native apps.' },
    ],
  },
  {
    code: 'BCS602',
    name: 'Machine Learning',
    sem: 6,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Concept Learning & Decision Trees', desc: 'Supervised learning foundations, Find-S, Candidate Elimination, ID3, and Gini.' },
      { unit: 2, name: 'Regression, SVM & Bayesian Learning', desc: 'Linear/logistic regression, Naive Bayes, kernel trick, and margin optimization.' },
      { unit: 3, name: 'Neural Networks, Clustering & Ensemble Methods', desc: 'Backpropagation, k-Means, hierarchical clustering, Random Forest, and boosting.' },
    ],
  },
  {
    code: 'BCSL606',
    name: 'Machine Learning Laboratory',
    sem: 6,
    credits: 1,
    category: 'Lab',
    type: 'Lab',
    topics: [
      { unit: 1, name: 'Data Preprocessing & Feature Engineering', desc: 'Scikit-learn pipelines, scaling, encoding, and cross-validation.' },
      { unit: 2, name: 'Classification & Regression Experiments', desc: 'Decision trees, k-NN, SVM, and confusion matrix evaluation.' },
      { unit: 3, name: 'Unsupervised & Ensemble Evaluation', desc: 'Clustering validation, ROC curves, and hyperparameter tuning.' },
    ],
  },
  {
    code: 'BCS685',
    name: 'Project Phase I',
    sem: 6,
    credits: 2,
    category: 'Project',
    type: 'Project',
    topics: [
      { unit: 1, name: 'Problem Identification & Literature Survey', desc: 'Domain gap analysis and technical feasibility assessment.' },
      { unit: 2, name: 'System Design & Architecture Specification', desc: 'SRS, modular diagrams, and methodology selection.' },
      { unit: 3, name: 'Preliminary Prototype & Phase-I Review', desc: 'Proof-of-concept demo and technical report evaluation.' },
    ],
  },
  // Sem 7
  {
    code: 'BCS701',
    name: 'Internet of Things (IoT)',
    sem: 7,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'IoT Architecture & Physical Endpoints', desc: 'Smart objects, sensors, actuators, and M2M gateways.' },
      { unit: 2, name: 'IoT Networking & Application Protocols', desc: '6LoWPAN, RPL, MQTT, CoAP, and security hardening.' },
      { unit: 3, name: 'IoT Platform Design & Edge Analytics', desc: 'Cloud data ingestion, real-time dashboards, and domain deployments.' },
    ],
  },
  {
    code: 'BCS702',
    name: 'Parallel Computing',
    sem: 7,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Parallel Hardware & Classifications', desc: 'Flynn taxonomy (SIMD/MIMD), interconnection networks, and cache coherence.' },
      { unit: 2, name: 'Performance Metrics & Shared Memory (OpenMP)', desc: 'Amdahl law, speedup, scalability, and OpenMP directives.' },
      { unit: 3, name: 'Distributed Memory (MPI) & GPU Programming (CUDA)', desc: 'Message passing collectives, thread blocks, and hybrid GPU kernels.' },
    ],
  },
  {
    code: 'BCS703',
    name: 'Cryptography & Network Security',
    sem: 7,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Classical Ciphers & Block Encryption (DES/AES)', desc: 'Substitution/transposition ciphers, Feistel structure, and AES transformations.' },
      { unit: 2, name: 'Public-Key Cryptography & Hash Functions', desc: 'RSA, Diffie-Hellman, ECC, SHA, and digital signatures.' },
      { unit: 3, name: 'Authentication, TLS & Network Defense', desc: 'Kerberos, X.509 certificates, IPsec, firewalls, and intrusion detection.' },
    ],
  },
  {
    code: 'BCS786',
    name: 'Major Project Phase-II',
    sem: 7,
    credits: 6,
    category: 'Project',
    type: 'Project',
    topics: [
      { unit: 1, name: 'Full-Stack Engineering & Model Implementation', desc: 'Iterative sprint execution and component integration.' },
      { unit: 2, name: 'Verification, Benchmarking & Performance Analysis', desc: 'Automated test suites, accuracy metrics, and scalability validation.' },
      { unit: 3, name: 'Dissertation Drafting & Final Defense', desc: 'Publication-ready documentation and external viva defense.' },
    ],
  },
  // Sem 8
  {
    code: 'BCS801A',
    name: 'Cloud Computing & DevOps',
    sem: 8,
    credits: 3,
    category: 'Professional Elective',
    type: 'Elective',
    topics: [
      { unit: 1, name: 'Cloud Service Models & Virtualization', desc: 'IaaS/PaaS/SaaS, containers, Docker, and Kubernetes orchestration.' },
      { unit: 2, name: 'CI/CD Pipelines & Infrastructure as Code', desc: 'Automated build/test pipelines, Terraform, and observability.' },
      { unit: 3, name: 'Cloud Security & Site Reliability', desc: 'IAM policies, SLAs, fault injection, and autoscaling.' },
    ],
  },
  {
    code: 'BCS802A',
    name: 'Edge AI & IoT Systems',
    sem: 8,
    credits: 3,
    category: 'Open Elective',
    type: 'Elective',
    topics: [
      { unit: 1, name: 'IoT Architectures & Edge Protocols', desc: 'MQTT, CoAP, LPWAN, and embedded gateway topologies.' },
      { unit: 2, name: 'Model Compression & TinyML', desc: 'Quantization, pruning, and inference on microcontrollers.' },
      { unit: 3, name: 'Real-Time Edge Telemetry & Analytics', desc: 'Stream processing, anomaly detection, and OTA deployment.' },
    ],
  },
  {
    code: 'BCS803',
    name: 'Internship (Industry / Research)',
    sem: 8,
    credits: 10,
    category: 'Project',
    type: 'Project',
    reviewNote: 'VTU 2022 Sem 8 also includes BCS801x/BCS802x Professional Elective NPTEL/Online slots; configure institution-approved electives before locking Sem 8 offerings.',
    topics: [
      { unit: 1, name: 'Industrial Onboarding & Problem Scoping', desc: 'Enterprise engineering workflow orientation and sprint planning.' },
      { unit: 2, name: 'Production Engineering & Applied Research', desc: '14–20 weeks industry/research execution and mentor reviews.' },
      { unit: 3, name: 'Internship Report & Evaluation Seminar', desc: 'Outcome documentation and technical presentation.' },
    ],
  },
];

// Official VTU 2022 Semesters 3–8 for AIML (BAI)
const AIML_SEM3_8: VtuCourseDef[] = [
  {
    code: 'BAI301',
    name: 'Mathematics for AI & ML',
    sem: 3,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Probability Distributions & Expectations', desc: 'Random variables, Binomial, Poisson, Normal, and Exponential models.' },
      { unit: 2, name: 'Joint Distributions & Markov Processes', desc: 'Bivariate distributions, covariance matrices, and Markov chains.' },
      { unit: 3, name: 'Statistical Inference & ANOVA', desc: 'Sampling distributions, hypothesis testing, and variance analysis.' },
    ],
  },
  {
    code: 'BAI302',
    name: 'Digital Design & Computer Organization',
    sem: 3,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Boolean Logic & Combinational Design', desc: 'K-maps, adders, multiplexers, and Verilog modeling.' },
      { unit: 2, name: 'Computer Organization & Instruction Sets', desc: 'Addressing modes, datapath control, and pipelining.' },
      { unit: 3, name: 'Memory Hierarchy & I/O Interfaces', desc: 'Cache organization, virtual memory, and DMA controllers.' },
    ],
  },
  {
    code: 'BAI303',
    name: 'Operating Systems',
    sem: 3,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'OS Architecture & Process Scheduling', desc: 'System calls, multithreading, and CPU scheduling algorithms.' },
      { unit: 2, name: 'Synchronization & Deadlock Management', desc: 'Semaphores, critical sections, and Banker deadlock avoidance.' },
      { unit: 3, name: 'Memory Management & Storage Systems', desc: 'Paging, page replacement, and file system implementation.' },
    ],
  },
  {
    code: 'BAI304',
    name: 'Data Structures and Applications',
    sem: 3,
    credits: 3,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Arrays, Stacks & Queues', desc: 'Linear structures, infix/postfix evaluation, and circular queues.' },
      { unit: 2, name: 'Linked Lists & Binary Search Trees', desc: 'Dynamic lists, tree traversals, BST, and AVL rotations.' },
      { unit: 3, name: 'Graphs & Hashing Techniques', desc: 'BFS, DFS, spanning traversals, and collision resolution.' },
    ],
  },
  {
    code: 'BAIL305',
    name: 'Data Structures Laboratory',
    sem: 3,
    credits: 1,
    category: 'Lab',
    type: 'Lab',
    topics: [
      { unit: 1, name: 'Stack & Queue Laboratory Drills', desc: 'Implementation of stacks, queues, and expression evaluators.' },
      { unit: 2, name: 'Linked Lists & Trees Implementation', desc: 'Dynamic memory linked structures and tree traversals.' },
      { unit: 3, name: 'Graph Traversal & Hashing Lab', desc: 'BFS/DFS connectivity and open-addressing hash tables.' },
    ],
  },
  {
    code: 'BAI401',
    name: 'Analysis & Design of Algorithms',
    sem: 4,
    credits: 3,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Algorithm Complexity & Divide-and-Conquer', desc: 'Asymptotic bounds, Merge sort, Quick sort, and master theorem.' },
      { unit: 2, name: 'Greedy & Dynamic Programming', desc: 'Shortest paths, MSTs, knapsack, and optimal substructure.' },
      { unit: 3, name: 'Backtracking & Complexity Theory', desc: 'State-space pruning, branch-and-bound, and NP-completeness.' },
    ],
  },
  {
    code: 'BAI402',
    name: 'Artificial Intelligence',
    sem: 4,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Intelligent Agents & Uninformed Search', desc: 'Problem formulation, BFS, DFS, and heuristic A* search.' },
      { unit: 2, name: 'Adversarial Search & Constraint Satisfaction', desc: 'Minimax, alpha-beta pruning, CSPs, and backtracking.' },
      { unit: 3, name: 'Knowledge Representation, Logic & Planning', desc: 'Propositional/first-order logic, Bayesian networks, and probabilistic reasoning.' },
    ],
  },
  {
    code: 'BAI403',
    name: 'Database Management Systems',
    sem: 4,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'ER Modeling & Relational Algebra', desc: 'Schema design, relational keys, and algebraic operators.' },
      { unit: 2, name: 'SQL Queries & Normalization (1NF–BCNF)', desc: 'Joins, aggregations, views, and functional dependency proofs.' },
      { unit: 3, name: 'Transactions, Concurrency & NoSQL', desc: 'ACID properties, 2PL protocols, and document databases.' },
    ],
  },
  {
    code: 'BAIL404',
    name: 'Analysis & Design of Algorithms Lab',
    sem: 4,
    credits: 1,
    category: 'Lab',
    type: 'Lab',
    topics: [
      { unit: 1, name: 'Sorting & Graph Algorithm Experiments', desc: 'Time-complexity profiling of divide-and-conquer and MST algorithms.' },
      { unit: 2, name: 'Dynamic Programming Lab Problems', desc: 'Matrix/graph shortest paths and knapsack solvers.' },
      { unit: 3, name: 'Backtracking & Branch-and-Bound Lab', desc: 'N-Queens and subset sum problem solvers.' },
    ],
  },
  {
    code: 'BAI501',
    name: 'Software Engineering & Project Management',
    sem: 5,
    credits: 3,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'SDLC & Agile Methodologies', desc: 'Iterative process models, Scrum roles, and backlog planning.' },
      { unit: 2, name: 'Requirements Modeling & Design Patterns', desc: 'UML architecture, modularity, and maintainability.' },
      { unit: 3, name: 'Software Quality Assurance & Risk Control', desc: 'Testing pyramids, effort estimation, and release pipelines.' },
    ],
  },
  {
    code: 'BAI502',
    name: 'Computer Networks',
    sem: 5,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Network Layers, MAC & Switching', desc: 'OSI/TCP-IP stack, error detection, and Ethernet switching.' },
      { unit: 2, name: 'IP Routing & Transport Protocols', desc: 'Subnetting, OSPF, BGP, TCP congestion control, and UDP.' },
      { unit: 3, name: 'Application Protocols & Network Labs', desc: 'HTTP, DNS, socket communication, and traffic simulation.' },
    ],
  },
  {
    code: 'BAI503',
    name: 'Theory of Computation',
    sem: 5,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Finite Automata & Regular Languages', desc: 'DFA, NFA, regular expressions, and pumping lemma.' },
      { unit: 2, name: 'Context-Free Grammars & PDAs', desc: 'Parse trees, CNF, and pushdown automata.' },
      { unit: 3, name: 'Turing Machines & Decidability', desc: 'Church-Turing thesis, halting problem, and P vs NP.' },
    ],
  },
  {
    code: 'BAIL504',
    name: 'Data Visualization Lab',
    sem: 5,
    credits: 1,
    category: 'Lab',
    type: 'Lab',
    topics: [
      { unit: 1, name: 'Exploratory Visual Analytics', desc: 'Matplotlib, Seaborn, and multivariate distribution plots.' },
      { unit: 2, name: 'Interactive Dashboards & Storytelling', desc: 'Plotly/Bokeh visualizations and perceptual encoding.' },
      { unit: 3, name: 'Time-Series & High-Dimensional Projection', desc: 'Dimensionality reduction plots and cohort visual reporting.' },
    ],
  },
  {
    code: 'BAI601',
    name: 'Natural Language Processing (NLP)',
    sem: 6,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Text Preprocessing & Language Modeling', desc: 'Tokenization, stemming, n-gram smoothing, and perplexity.' },
      { unit: 2, name: 'Syntax, POS Tagging & Embeddings', desc: 'HMMs, Word2Vec, GloVe, and dependency parsing.' },
      { unit: 3, name: 'Sequence Models, Transformers & Applications', desc: 'Attention mechanisms, BERT, sentiment analysis, and QA.' },
    ],
  },
  {
    code: 'BAI602',
    name: 'Machine Learning - I',
    sem: 6,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Supervised Learning & Decision Trees', desc: 'Hypothesis space, entropy, information gain, and overfitting.' },
      { unit: 2, name: 'Linear Models, SVM & Bayesian Classifiers', desc: 'Gradient descent, logistic regression, SVM kernels, and Naive Bayes.' },
      { unit: 3, name: 'Ensemble Methods & Model Evaluation', desc: 'Bagging, Random Forests, cross-validation, and precision/recall.' },
    ],
  },
  {
    code: 'BAIL606',
    name: 'Machine Learning Lab',
    sem: 6,
    credits: 1,
    category: 'Lab',
    type: 'Lab',
    topics: [
      { unit: 1, name: 'Feature Engineering & Data Pipelines', desc: 'Imputation, scaling, train-test splits, and cross-validation.' },
      { unit: 2, name: 'Classification & Regression Lab', desc: 'Linear/logistic models, SVM, and decision trees on real datasets.' },
      { unit: 3, name: 'Clustering & Model Tuning Lab', desc: 'k-Means, PCA, and grid search hyperparameter optimization.' },
    ],
  },
  {
    code: 'BAI685',
    name: 'Project Phase I',
    sem: 6,
    credits: 2,
    category: 'Project',
    type: 'Project',
    topics: [
      { unit: 1, name: 'AI Problem Formulation & Literature Review', desc: 'Research paper synthesis and dataset selection.' },
      { unit: 2, name: 'Baseline Model Design & Architecture', desc: 'Pipeline specification and evaluation protocol.' },
      { unit: 3, name: 'Phase-I Prototype & Review Defense', desc: 'Preliminary experiments and milestone reporting.' },
    ],
  },
  {
    code: 'BAI701',
    name: 'Deep Learning & Reinforcement Learning',
    sem: 7,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Deep Feedforward & Convolutional Networks', desc: 'Backpropagation, batch norm, CNN architectures, and regularization.' },
      { unit: 2, name: 'Recurrent Networks, Attention & Generative Models', desc: 'LSTM, GRU, autoencoders, GANs, and transformer architectures.' },
      { unit: 3, name: 'Markov Decision Processes & Reinforcement Learning', desc: 'Q-learning, policy gradients, DQN, and actor-critic agents.' },
    ],
  },
  {
    code: 'BAI702',
    name: 'Machine Learning - II',
    sem: 7,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Advanced Ensemble & Boosting Frameworks', desc: 'AdaBoost, Gradient Boosting, XGBoost, and stacking.' },
      { unit: 2, name: 'Probabilistic Graphical Models & Semi-Supervised ML', desc: 'Expectation-maximization, GMMs, HMMs, and active learning.' },
      { unit: 3, name: 'MLOps, Fairness & Scalable Deployment', desc: 'Model drift, explainability (SHAP), and serving pipelines.' },
    ],
  },
  {
    code: 'BAI703',
    name: 'Data Security & Privacy',
    sem: 7,
    credits: 3,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Applied Cryptography & Access Control', desc: 'Symmetric/asymmetric encryption, PKI, and RBAC models.' },
      { unit: 2, name: 'Privacy-Preserving Analytics', desc: 'k-anonymity, l-diversity, and differential privacy.' },
      { unit: 3, name: 'Adversarial ML & Data Governance', desc: 'Model poisoning defense, federated privacy, and compliance.' },
    ],
  },
  {
    code: 'BAI786',
    name: 'Major Project Phase-II',
    sem: 7,
    credits: 6,
    category: 'Project',
    type: 'Project',
    topics: [
      { unit: 1, name: 'Deep Learning System Implementation', desc: 'Model training, tuning, and full application integration.' },
      { unit: 2, name: 'Ablation Studies & Empirical Benchmarking', desc: 'Statistical validation against baseline models.' },
      { unit: 3, name: 'Technical Thesis & Final Viva', desc: 'Complete engineering dissertation and panel presentation.' },
    ],
  },
  {
    code: 'BAI801A',
    name: 'Generative AI & Large Language Models',
    sem: 8,
    credits: 3,
    category: 'Professional Elective',
    type: 'Elective',
    topics: [
      { unit: 1, name: 'Transformer Foundations & Tokenization', desc: 'Multi-head self-attention, positional encoding, and pretraining objectives.' },
      { unit: 2, name: 'Fine-Tuning, LoRA & Retrieval Augmentation', desc: 'Parameter-efficient adaptation, vector indexes, and RAG pipelines.' },
      { unit: 3, name: 'Alignment, Evaluation & Responsible GenAI', desc: 'RLHF, hallucination mitigation, and latency optimization.' },
    ],
  },
  {
    code: 'BAI803',
    name: 'Internship (Industry / Research)',
    sem: 8,
    credits: 10,
    category: 'Project',
    type: 'Project',
    reviewNote: 'VTU 2022 Sem 8 AIML also includes BAI801x/BAI802x NPTEL/Online elective options; verify institution elective slots.',
    topics: [
      { unit: 1, name: 'Applied AI/ML Industry Onboarding', desc: 'Production ML workflows and problem definition.' },
      { unit: 2, name: 'Model Engineering & Research Execution', desc: '14–20 weeks industry/research deliverables.' },
      { unit: 3, name: 'Internship Defense & Technical Report', desc: 'Final assessment and industry mentor evaluation.' },
    ],
  },
];

// Official VTU 2022 Semesters 3–8 for ECE (BEC)
const ECE_SEM3_8: VtuCourseDef[] = [
  {
    code: 'BEC301',
    name: 'Mathematics-III for EC Engineering',
    sem: 3,
    credits: 3,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Fourier Series & Fourier Transforms', desc: 'Periodic waveforms, half-range expansions, and spectral transforms.' },
      { unit: 2, name: 'Z-Transforms & Difference Equations', desc: 'Discrete-time transforms, ROC, and LTI system analysis.' },
      { unit: 3, name: 'Complex Variables & Probability', desc: 'Analytic functions, Cauchy theorem, and random processes.' },
    ],
  },
  {
    code: 'BEC302',
    name: 'Digital System Design using Verilog',
    sem: 3,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Combinational Logic & Minimization', desc: 'K-maps, Quine-McCluskey, and Verilog gate/dataflow modeling.' },
      { unit: 2, name: 'Sequential Circuits & FSM Design', desc: 'Latches, flip-flops, counters, and Mealy/Moore state machines.' },
      { unit: 3, name: 'Behavioral Verilog & Synthesis', desc: 'Always blocks, testbenches, and FPGA synthesis flows.' },
    ],
  },
  {
    code: 'BEC303',
    name: 'Electronic Principles and Circuits',
    sem: 3,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'BJT & MOSFET Small-Signal Modeling', desc: 'Biasing stability, hybrid-pi models, and frequency response.' },
      { unit: 2, name: 'Feedback Amplifiers & Oscillators', desc: 'Feedback topologies, RC/LC oscillators, and crystal stability.' },
      { unit: 3, name: 'Power Amplifiers & Op-Amp Circuits', desc: 'Class A/B/AB stages, active filters, and comparators.' },
    ],
  },
  {
    code: 'BEC304',
    name: 'Network Analysis',
    sem: 3,
    credits: 3,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Mesh, Nodal & Network Theorems', desc: 'Superposition, Thevenin, Norton, and maximum power transfer.' },
      { unit: 2, name: 'Resonance & Transient Analysis', desc: 'Series/parallel resonance and Laplace-domain switching transients.' },
      { unit: 3, name: 'Two-Port Networks & Graph Theory', desc: 'Z, Y, h, and ABCD parameters with interconnected two-ports.' },
    ],
  },
  {
    code: 'BECL305',
    name: 'Analog and Digital Systems Design Laboratory',
    sem: 3,
    credits: 1,
    category: 'Lab',
    type: 'Lab',
    topics: [
      { unit: 1, name: 'Op-Amp & BJT Amplifier Experiments', desc: 'Design and testing of rectifiers, filters, and active amplifiers.' },
      { unit: 2, name: 'Combinational Digital Circuits Lab', desc: 'Adders, multiplexers, and comparators using HDL/ICs.' },
      { unit: 3, name: 'Sequential Counters & FSM Lab', desc: 'Shift registers, synchronous counters, and Verilog simulation.' },
    ],
  },
  {
    code: 'BEC401',
    name: 'Electromagnetic Theory',
    sem: 4,
    credits: 3,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Electrostatics & Gauss Law', desc: 'Coulomb law, electric flux density, divergence, and Poisson equation.' },
      { unit: 2, name: 'Magnetostatics & Maxwell Equations', desc: 'Biot-Savart, Ampere law, Faraday law, and displacement current.' },
      { unit: 3, name: 'Uniform Plane Waves & Transmission Lines', desc: 'Wave propagation in dielectrics/conductors, Poynting vector, and SWR.' },
    ],
  },
  {
    code: 'BEC402',
    name: 'Principles of Communication Systems',
    sem: 4,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Amplitude & Angle Modulation', desc: 'AM, DSB-SC, SSB, FM, PM, and superheterodyne receivers.' },
      { unit: 2, name: 'Random Processes & Noise Analysis', desc: 'PSD, AWGN, and SNR performance in analog communication.' },
      { unit: 3, name: 'Pulse Modulation & Digital Baseband', desc: 'Sampling theorem, PAM, PCM, DPCM, and delta modulation.' },
    ],
  },
  {
    code: 'BEC403',
    name: 'Control Systems',
    sem: 4,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Mathematical Modeling & Block Diagrams', desc: 'Transfer functions, signal flow graphs, and Mason gain formula.' },
      { unit: 2, name: 'Time Response & Routh-Hurwitz Stability', desc: 'First/second-order transient specs, steady-state errors, and root locus.' },
      { unit: 3, name: 'Frequency Domain & State-Space Analysis', desc: 'Bode plots, Nyquist criterion, compensators, and state transitions.' },
    ],
  },
  {
    code: 'BECL404',
    name: 'Communication Laboratory',
    sem: 4,
    credits: 1,
    category: 'Lab',
    type: 'Lab',
    topics: [
      { unit: 1, name: 'AM/FM Modulation & Demodulation Lab', desc: 'Hardware modulation index and bandwidth measurements.' },
      { unit: 2, name: 'Sampling & Pulse Code Modulation Lab', desc: 'PAM, PWM, and TDM multiplexing experiments.' },
      { unit: 3, name: 'Active Filters & PLL Circuits', desc: 'Butterworth filter and phase-locked loop testing.' },
    ],
  },
  {
    code: 'BEC501',
    name: 'Technological Innovation and Management Entrepreneurship',
    sem: 5,
    credits: 3,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Management Principles & Planning', desc: 'Functions of management, organizational structures, and leadership.' },
      { unit: 2, name: 'Entrepreneurship & Venture Creation', desc: 'Startup ideation, business model canvas, and MSME ecosystem.' },
      { unit: 3, name: 'Technology Innovation & Project Appraisal', desc: 'IP strategy, feasibility analysis, and financial management.' },
    ],
  },
  {
    code: 'BEC502',
    name: 'Digital Signal Processing',
    sem: 5,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Discrete Fourier Transform & FFT', desc: 'DFT properties, circular convolution, DIT-FFT and DIF-FFT algorithms.' },
      { unit: 2, name: 'IIR Digital Filter Design', desc: 'Butterworth and Chebyshev analog prototypes, bilinear transformation.' },
      { unit: 3, name: 'FIR Filter Design & DSP Processors', desc: 'Windowing techniques, linear phase realizations, and quantization.' },
    ],
  },
  {
    code: 'BEC503',
    name: 'Digital Communication',
    sem: 5,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Geometric Signal Representation & Matched Filters', desc: 'Gram-Schmidt orthogonalization, correlation receivers, and MAP.' },
      { unit: 2, name: 'Passband Modulation & Error Performance', desc: 'ASK, BPSK, QPSK, QAM, FSK, and BER probability derivations.' },
      { unit: 3, name: 'Information Theory & Error-Control Coding', desc: 'Entropy, Shannon capacity, linear block codes, and convolutional codes.' },
    ],
  },
  {
    code: 'BECL504',
    name: 'Digital Communication Laboratory',
    sem: 5,
    credits: 1,
    category: 'Lab',
    type: 'Lab',
    topics: [
      { unit: 1, name: 'Line Coding & Digital Modulation Lab', desc: 'ASK, FSK, PSK, and QPSK generation and detection.' },
      { unit: 2, name: 'Error Performance & Eye Diagram Testing', desc: 'Constellation plots and noise margin measurements.' },
      { unit: 3, name: 'Error-Control Coding Simulation', desc: 'Hamming, cyclic, and Viterbi decoding simulations.' },
    ],
  },
  {
    code: 'BEC601',
    name: 'Embedded System Design',
    sem: 6,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Embedded Architecture & ARM Cortex-M', desc: 'SoC architecture, GPIO, timers, ADC, and serial buses (I2C/SPI/UART).' },
      { unit: 2, name: 'Embedded Firmware & Interrupt Design', desc: 'Memory-mapped I/O, DMA, low-power modes, and device drivers.' },
      { unit: 3, name: 'Real-Time Operating Systems (RTOS)', desc: 'Task scheduling, semaphores, priority inversion, and embedded testing.' },
    ],
  },
  {
    code: 'BEC602',
    name: 'VLSI Design and Testing',
    sem: 6,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'MOS Transistor Theory & CMOS Inverter', desc: 'IV characteristics, scaling, DC transfer, and noise margins.' },
      { unit: 2, name: 'CMOS Combinational & Sequential Circuits', desc: 'Stick diagrams, layout design rules, dynamic logic, and SRAM.' },
      { unit: 3, name: 'VLSI Testing, Fault Models & DFT', desc: 'Stuck-at faults, ATPG, scan chains, and BIST architectures.' },
    ],
  },
  {
    code: 'BECL606',
    name: 'VLSI Design and Testing Laboratory',
    sem: 6,
    credits: 1,
    category: 'Lab',
    type: 'Lab',
    topics: [
      { unit: 1, name: 'CMOS Schematic & Transient Simulation', desc: 'Inverter, NAND, and NOR gate delay/power characterization.' },
      { unit: 2, name: 'Physical Layout, DRC & LVS Verification', desc: 'Standard cell layout and parasitic extraction.' },
      { unit: 3, name: 'ASIC RTL-to-GDSII Flow', desc: 'Synthesis, static timing analysis, and post-layout verification.' },
    ],
  },
  {
    code: 'BEC685',
    name: 'Project Phase I',
    sem: 6,
    credits: 2,
    category: 'Project',
    type: 'Project',
    topics: [
      { unit: 1, name: 'Hardware/Signal System Problem Definition', desc: 'Literature survey and component trade-off analysis.' },
      { unit: 2, name: 'Schematic, Simulation & Architecture Design', desc: 'Sub-system modeling and feasibility verification.' },
      { unit: 3, name: 'Phase-I Prototype & Evaluation', desc: 'Initial bench/simulation review and technical documentation.' },
    ],
  },
  {
    code: 'BEC701',
    name: 'Microwave Engineering and Antenna Theory',
    sem: 7,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Waveguides, Smith Chart & S-Parameters', desc: 'TE/TM modes, impedance matching, and scattering matrices.' },
      { unit: 2, name: 'Microwave Passive Components & Sources', desc: 'Directional couplers, circulators, Gunn diodes, and klystrons.' },
      { unit: 3, name: 'Antenna Parameters, Arrays & Radiation', desc: 'Dipoles, Friis formula, broadside/end-fire arrays, and microstrip antennas.' },
    ],
  },
  {
    code: 'BEC702',
    name: 'Computer Networks and Protocols',
    sem: 7,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Physical, Data Link & Switching', desc: 'Framing, MAC protocols, Ethernet, and switching fabrics.' },
      { unit: 2, name: 'IP Routing & Quality of Service', desc: 'IPv4/IPv6 addressing, routing protocols, and congestion control.' },
      { unit: 3, name: 'Transport, Application Protocols & Security', desc: 'TCP/UDP sockets, DNS, HTTP, and cryptographic protocols.' },
    ],
  },
  {
    code: 'BEC703',
    name: 'Wireless Communication Systems',
    sem: 7,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Cellular Concepts & Radio Propagation', desc: 'Frequency reuse, handoff, large-scale path loss, and fading channels.' },
      { unit: 2, name: 'Equalization, Diversity & OFDM', desc: 'Multipath mitigation, RAKE receivers, and multicarrier modulation.' },
      { unit: 3, name: 'MIMO, LTE & 5G NR Architectures', desc: 'Spatial multiplexing, beamforming, and modern cellular networks.' },
    ],
  },
  {
    code: 'BEC786',
    name: 'Major Project Phase-II',
    sem: 7,
    credits: 6,
    category: 'Project',
    type: 'Project',
    topics: [
      { unit: 1, name: 'System Integration & Hardware/Firmware Build', desc: 'End-to-end engineering realization.' },
      { unit: 2, name: 'Performance Testing & Validation', desc: 'Benchmarks, oscilloscope/RF/BER validation.' },
      { unit: 3, name: 'Thesis Documentation & Final Defense', desc: 'Publication-standard report and viva voce.' },
    ],
  },
  {
    code: 'BEC801A',
    name: '5G & Satellite Communication Systems',
    sem: 8,
    credits: 3,
    category: 'Professional Elective',
    type: 'Elective',
    topics: [
      { unit: 1, name: '5G NR Numerology & Massive MIMO', desc: 'mmWave propagation, beamforming, and network slicing.' },
      { unit: 2, name: 'Orbital Mechanics & Link Budgets', desc: 'GEO/LEO constellations, transponder design, and attenuation.' },
      { unit: 3, name: 'Non-Terrestrial Networks & Telemetry', desc: 'SATCOM integration with 5G core and earth station receivers.' },
    ],
  },
  {
    code: 'BEC803',
    name: 'Internship (Industry / Research)',
    sem: 8,
    credits: 16,
    category: 'Project',
    type: 'Project',
    reviewNote: 'VTU 2022 Sem 8 ECE also provides BEC801x/BEC802x online electives; verify institution elective mapping.',
    topics: [
      { unit: 1, name: 'Industrial Engineering Onboarding', desc: 'Semiconductor/Telecom/Embedded domain project scoping.' },
      { unit: 2, name: 'Applied Design & Execution', desc: '14–20 weeks industry/research execution.' },
      { unit: 3, name: 'Final Technical Report & Seminar', desc: 'Outcome presentation and external assessment.' },
    ],
  },
];

// Official VTU 2022 Semesters 3–7 for Electronics & Instrumentation Engineering (BEI)
// Mapped to ICE department and explicitly flagged for Admin verification (VTU uses EI / BEI)
const BEI_SEM3_7_FOR_ICE: VtuCourseDef[] = [
  {
    code: 'BEI302',
    name: 'Analog Electronic Circuits',
    sem: 3,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    reviewNote: 'Mapped from official VTU 2022 Electronics & Instrumentation (EI) scheme to ICE department; verify ICE-specific board equivalence.',
    topics: [
      { unit: 1, name: 'BJT & FET Amplifier Analysis', desc: 'Small-signal modeling, biasing networks, and frequency response.' },
      { unit: 2, name: 'Feedback Amplifiers & Power Stages', desc: 'Negative feedback topologies, oscillators, and Class AB output stages.' },
      { unit: 3, name: 'Operational Amplifier Linear & Non-Linear Applications', desc: 'Instrumentation amplifiers, active filters, and precision rectifiers.' },
    ],
  },
  {
    code: 'BEI303',
    name: 'Digital Design and HDL',
    sem: 3,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    reviewNote: 'Mapped from official VTU 2022 EI scheme (BEI303); verify ICE equivalence.',
    topics: [
      { unit: 1, name: 'Combinational Logic & K-Map Optimization', desc: 'Boolean minimization, encoders, decoders, and arithmetic units.' },
      { unit: 2, name: 'Sequential Circuits & Counters', desc: 'Flip-flops, shift registers, and synchronous state machines.' },
      { unit: 3, name: 'Verilog HDL Modeling & Simulation', desc: 'Structural, dataflow, and behavioral HDL testbenches.' },
    ],
  },
  {
    code: 'BEI304',
    name: 'Measurement and Transducers',
    sem: 3,
    credits: 3,
    category: 'Core',
    type: 'Theory',
    reviewNote: 'Mapped from official VTU 2022 EI scheme (BEI304); verify ICE equivalence.',
    topics: [
      { unit: 1, name: 'Measurement Standards, Error Analysis & Bridges', desc: 'Static/dynamic characteristics, Wheatstone, Maxwell, and Schering bridges.' },
      { unit: 2, name: 'Resistive, Inductive & Capacitive Transducers', desc: 'Strain gauges, LVDT, thermistors, RTDs, and capacitive sensors.' },
      { unit: 3, name: 'Piezoelectric, Optical & Smart Sensors', desc: 'Hall sensors, thermocouples, MEMS transducers, and calibration.' },
    ],
  },
  {
    code: 'BEIL305',
    name: 'Measurement and Transducers Laboratory',
    sem: 3,
    credits: 1,
    category: 'Lab',
    type: 'Lab',
    reviewNote: 'Mapped from official VTU 2022 EI scheme (BEIL305).',
    topics: [
      { unit: 1, name: 'AC & DC Bridge Calibration Labs', desc: 'Precision impedance and resistance bridge measurements.' },
      { unit: 2, name: 'Strain Gauge, LVDT & Temperature Transducers', desc: 'Sensitivity and linearity characterization.' },
      { unit: 3, name: 'Signal Conditioning & Instrumentation Amplifier Lab', desc: 'Offset nulling, gain calibration, and noise filtering.' },
    ],
  },
  {
    code: 'BEI401',
    name: 'Signal Conditioning and Data Acquisition Circuits',
    sem: 4,
    credits: 3,
    category: 'Core',
    type: 'Theory',
    reviewNote: 'Mapped from official VTU 2022 EI scheme (BEI401).',
    topics: [
      { unit: 1, name: 'Instrumentation Amplifiers & Isolation', desc: 'Three-op-amp IA, CMRR optimization, and opto/transformer isolation.' },
      { unit: 2, name: 'A/D, D/A Conversion & Sample-Hold Circuits', desc: 'SAR, Sigma-Delta ADCs, R-2R ladders, and aliasing filters.' },
      { unit: 3, name: 'Data Acquisition & Industrial Signal Standards', desc: '4–20 mA loops, HART protocol, and LabVIEW/DAQ interfacing.' },
    ],
  },
  {
    code: 'BEI402',
    name: 'Embedded Controllers',
    sem: 4,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    reviewNote: 'Mapped from official VTU 2022 EI scheme (BEI402).',
    topics: [
      { unit: 1, name: 'Microcontroller Architecture & Instruction Set', desc: 'Registers, memory map, addressing modes, and assembly basics.' },
      { unit: 2, name: 'On-Chip Timers, Interrupts & Serial Interfaces', desc: 'PWM generation, UART, SPI, I2C, and interrupt priorities.' },
      { unit: 3, name: 'Sensor, ADC & Actuator Interfacing', desc: 'Embedded C firmware for relays, steppers, LCDs, and closed-loop sensing.' },
    ],
  },
  {
    code: 'BEI403',
    name: 'Control Systems',
    sem: 4,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    reviewNote: 'Mapped from official VTU 2022 EI scheme (BEI403).',
    topics: [
      { unit: 1, name: 'System Modeling & Transfer Functions', desc: 'Mechanical/electrical analogies, block diagrams, and signal flow graphs.' },
      { unit: 2, name: 'Time-Domain Stability & Root Locus', desc: 'Transient specs, Routh-Hurwitz criterion, and root locus design.' },
      { unit: 3, name: 'Frequency Response & State-Space Control', desc: 'Bode/Nyquist plots, PID compensation, and controllability.' },
    ],
  },
  {
    code: 'BEI501',
    name: 'Technological Innovation Management & Entrepreneurship',
    sem: 5,
    credits: 3,
    category: 'Core',
    type: 'Theory',
    reviewNote: 'Mapped from official VTU 2022 EI scheme (BEI501).',
    topics: [
      { unit: 1, name: 'Engineering Management & Planning', desc: 'Decision making, organization, and operational leadership.' },
      { unit: 2, name: 'Entrepreneurial Process & Business Models', desc: 'Opportunity discovery, venture financing, and project appraisal.' },
      { unit: 3, name: 'Technology Commercialization & IP', desc: 'Patents, regulatory compliance, and industrial startups.' },
    ],
  },
  {
    code: 'BEI502',
    name: 'Process Instrumentation',
    sem: 5,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    reviewNote: 'Mapped from official VTU 2022 EI scheme (BEI502).',
    topics: [
      { unit: 1, name: 'Temperature & Pressure Measurement', desc: 'Thermocouples, pyrometers, Bourdon tubes, and DP transmitters.' },
      { unit: 2, name: 'Flow & Level Instrumentation', desc: 'Orifice/Venturi meters, Coriolis, ultrasonic, and radar level sensors.' },
      { unit: 3, name: 'Analytical Instrumentation & Safety', desc: 'pH, conductivity, chromatography, and intrinsic safety barriers.' },
    ],
  },
  {
    code: 'BEI503',
    name: 'Digital Signal Processing',
    sem: 5,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    reviewNote: 'Mapped from official VTU 2022 EI scheme (BEI503).',
    topics: [
      { unit: 1, name: 'Discrete Signals, DFT & FFT', desc: 'Linear/circular convolution, radix-2 FFT, and spectral estimation.' },
      { unit: 2, name: 'IIR Filter Design', desc: 'Impulse invariance, bilinear transform, and Butterworth/Chebyshev filters.' },
      { unit: 3, name: 'FIR Filters & Biomedical/Industrial Filtering', desc: 'Window methods, notch filters, and real-time DSP architectures.' },
    ],
  },
  {
    code: 'BEI601',
    name: 'ARM Processors',
    sem: 6,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    reviewNote: 'Mapped from official VTU 2022 EI scheme (BEI601).',
    topics: [
      { unit: 1, name: 'ARM Architecture & Programmer Model', desc: 'Pipeline, operating modes, exception vectors, and memory map.' },
      { unit: 2, name: 'ARM/Thumb Instruction Set & Embedded C', desc: 'Load-store operations, conditional execution, and compiler optimization.' },
      { unit: 3, name: 'ARM Cortex Peripherals & Control Interfacing', desc: 'NVIC, DMA, ADC, DAC, and CAN bus instrumentation.' },
    ],
  },
  {
    code: 'BEI602',
    name: 'Process Control Systems',
    sem: 6,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    reviewNote: 'Mapped from official VTU 2022 EI scheme (BEI602).',
    topics: [
      { unit: 1, name: 'Process Dynamics & Mathematical Modeling', desc: 'First/second-order processes, dead time, and self-regulation.' },
      { unit: 2, name: 'PID Control & Loop Tuning', desc: 'Ziegler-Nichols, Cohen-Coon, anti-reset windup, and final control elements.' },
      { unit: 3, name: 'Multiloop & Advanced Process Control', desc: 'Cascade, feedforward, ratio, split-range, and decoupler control.' },
    ],
  },
  {
    code: 'BEI701',
    name: 'PLC, DCS and SCADA in Process Automation',
    sem: 7,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    reviewNote: 'Mapped from official VTU 2022 EI scheme (BEI701).',
    topics: [
      { unit: 1, name: 'PLC Hardware & Ladder Logic Programming', desc: 'I/O modules, IEC 61131-3, timers, counters, and sequential function charts.' },
      { unit: 2, name: 'Distributed Control Systems (DCS)', desc: 'DCS architecture, fieldbus (Modbus/Profibus/OPC UA), and redundancy.' },
      { unit: 3, name: 'SCADA & Industrial HMI Engineering', desc: 'RTUs, telemetry, alarm management, and cybersecurity in OT.' },
    ],
  },
  {
    code: 'BEI702',
    name: 'VLSI Design',
    sem: 7,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    reviewNote: 'Mapped from official VTU 2022 EI scheme (BEI702).',
    topics: [
      { unit: 1, name: 'MOS Device Physics & CMOS Inverter', desc: 'Channel equations, scaling, delay estimation, and power dissipation.' },
      { unit: 2, name: 'Combinational & Sequential CMOS Logic', desc: 'Transmission gates, dynamic CMOS, and latch/register layouts.' },
      { unit: 3, name: 'Subsystems, Mixed-Signal & Testing', desc: 'Data converters, SRAM cells, and design-for-testability.' },
    ],
  },
  {
    code: 'BEI703',
    name: 'Lasers and Optical Instrumentation',
    sem: 7,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    reviewNote: 'Mapped from official VTU 2022 EI scheme (BEI703).',
    topics: [
      { unit: 1, name: 'Laser Principles & Industrial Lasers', desc: 'He-Ne, Nd:YAG, CO2, semiconductor lasers, and Q-switching.' },
      { unit: 2, name: 'Optical Components, Detectors & Interferometry', desc: 'Photodiodes, PMTs, Michelson/Fabry-Perot interferometers.' },
      { unit: 3, name: 'Fiber-Optic Sensors & Industrial Metrology', desc: 'FBG sensors, laser Doppler velocimetry, and holography.' },
    ],
  },
  {
    code: 'BEI786',
    name: 'Major Project Phase-II',
    sem: 7,
    credits: 6,
    category: 'Project',
    type: 'Project',
    reviewNote: 'Mapped from official VTU 2022 EI scheme (BEI786).',
    topics: [
      { unit: 1, name: 'Automation/Instrumentation Hardware Build', desc: 'Sensor/controller integration and signal validation.' },
      { unit: 2, name: 'Closed-Loop Testing & Calibration', desc: 'Error profiling, repeatability, and safety verification.' },
      { unit: 3, name: 'Dissertation & Final Viva Defense', desc: 'Technical documentation and evaluation seminar.' },
    ],
  },
  {
    code: 'BEI801A',
    name: 'Industrial IoT & Smart Automation',
    sem: 8,
    credits: 3,
    category: 'Professional Elective',
    type: 'Elective',
    reviewNote: 'VTU 2022 Sem 8 EI/ICE elective slot.',
    topics: [
      { unit: 1, name: 'Smart Field Devices & Industrial Protocols', desc: 'OPC UA, Modbus TCP, and wireless sensor networks.' },
      { unit: 2, name: 'Predictive Maintenance & Edge Gateways', desc: 'Vibration/thermal anomaly telemetry and cloud connectors.' },
      { unit: 3, name: 'Industry 4.0 Digital Twins', desc: 'Closed-loop cyber-physical plant simulation.' },
    ],
  },
  {
    code: 'BEI803',
    name: 'Internship (Industry / Research)',
    sem: 8,
    credits: 16,
    category: 'Project',
    type: 'Project',
    reviewNote: 'Mapped from official VTU 2022 EI/ICE Sem 8 internship structure (BEI803).',
    topics: [
      { unit: 1, name: 'Plant Automation & Instrumentation Onboarding', desc: 'Process control workflow orientation and safety compliance.' },
      { unit: 2, name: 'Field Engineering & Calibration Execution', desc: '14–20 weeks industry/research deliverables.' },
      { unit: 3, name: 'Internship Technical Report & Defense', desc: 'External viva and mentor evaluation.' },
    ],
  },
];

// Official VTU 2022 Semesters 3–7 for AI & DS (BAD)
const AIDS_SEM3_7: VtuCourseDef[] = [
  {
    code: 'BAD301',
    name: 'Mathematics for Computer Science / AI & DS',
    sem: 3,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Probability Distributions & Random Variables', desc: 'Discrete/continuous distributions and expectations.' },
      { unit: 2, name: 'Joint Distributions & Markov Chains', desc: 'Covariance, transition matrices, and stationary vectors.' },
      { unit: 3, name: 'Statistical Inference & ANOVA', desc: 'Sampling theory, hypothesis testing, and ANOVA.' },
    ],
  },
  {
    code: 'BAD302',
    name: 'Digital Design & Computer Organization',
    sem: 3,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Boolean Logic & Combinational Circuits', desc: 'K-maps, multiplexers, decoders, and Verilog.' },
      { unit: 2, name: 'Instruction Set & Datapath Organization', desc: 'Addressing modes, pipelining, and control units.' },
      { unit: 3, name: 'Memory Hierarchy & I/O Systems', desc: 'Cache mapping, virtual memory, and DMA.' },
    ],
  },
  {
    code: 'BAD303',
    name: 'Operating Systems',
    sem: 3,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'OS Structures & Process Scheduling', desc: 'System calls, threads, and CPU scheduling.' },
      { unit: 2, name: 'Synchronization & Deadlocks', desc: 'Semaphores, monitors, and deadlock recovery.' },
      { unit: 3, name: 'Virtual Memory & File Systems', desc: 'Paging, page replacement, and disk I/O.' },
    ],
  },
  {
    code: 'BAD304',
    name: 'Data Structures and Applications',
    sem: 3,
    credits: 3,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Linear Structures: Stacks & Queues', desc: 'Arrays, dynamic allocation, and circular queues.' },
      { unit: 2, name: 'Linked Lists & Balanced Trees', desc: 'Singly/doubly linked lists, BST, and AVL trees.' },
      { unit: 3, name: 'Graphs & Hashing', desc: 'BFS, DFS, and hash collision resolution.' },
    ],
  },
  {
    code: 'BAD401',
    name: 'Analysis & Design of Algorithms',
    sem: 4,
    credits: 3,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Asymptotic Analysis & Divide-and-Conquer', desc: 'Recurrence proofs, sorting, and binary search.' },
      { unit: 2, name: 'Greedy & Dynamic Programming', desc: 'Shortest paths, MSTs, and optimal substructure.' },
      { unit: 3, name: 'Backtracking & Complexity Classes', desc: 'Branch-and-bound and NP-completeness.' },
    ],
  },
  {
    code: 'BAD402',
    name: 'Artificial Intelligence',
    sem: 4,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Intelligent Agents & Heuristic Search', desc: 'BFS, DFS, A*, and informed search strategies.' },
      { unit: 2, name: 'Game Playing & Constraint Satisfaction', desc: 'Minimax, alpha-beta pruning, and CSP solvers.' },
      { unit: 3, name: 'Knowledge Representation & Uncertain Reasoning', desc: 'First-order logic and Bayesian networks.' },
    ],
  },
  {
    code: 'BAD501',
    name: 'Software Engineering & Project Management',
    sem: 5,
    credits: 3,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Process Models & Agile Scrum', desc: 'SDLC models, agile estimation, and sprints.' },
      { unit: 2, name: 'Requirements & Architecture Modeling', desc: 'SRS, UML design, and system decomposition.' },
      { unit: 3, name: 'Verification, Testing & Quality Management', desc: 'Test coverage, CI/CD, and project risk metrics.' },
    ],
  },
  {
    code: 'BAD502',
    name: 'Computer Networks',
    sem: 5,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Physical & Data Link Layers', desc: 'OSI model, error control, MAC, and Ethernet.' },
      { unit: 2, name: 'Network Routing & IP Protocols', desc: 'IPv4/IPv6, CIDR, OSPF, and BGP.' },
      { unit: 3, name: 'Transport & Application Layer Protocols', desc: 'TCP congestion control, UDP, HTTP, and DNS.' },
    ],
  },
  {
    code: 'BAD503',
    name: 'Theory of Computation',
    sem: 5,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Finite Automata & Regular Languages', desc: 'DFA, NFA, regular expressions, and pumping lemma.' },
      { unit: 2, name: 'Context-Free Grammars & PDAs', desc: 'Parsing, ambiguity, and pushdown automata.' },
      { unit: 3, name: 'Turing Machines & Undecidability', desc: 'Computability, halting problem, and complexity.' },
    ],
  },
  {
    code: 'BAD601',
    name: 'Big Data Analytics',
    sem: 6,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Distributed File Systems & Hadoop', desc: 'HDFS architecture, MapReduce, and YARN scheduling.' },
      { unit: 2, name: 'Spark, Streaming & NoSQL Engines', desc: 'RDDs, Spark SQL, Kafka streams, and columnar stores.' },
      { unit: 3, name: 'Large-Scale Graph & Predictive Analytics', desc: 'PageRank, recommendation engines, and cluster ML.' },
    ],
  },
  {
    code: 'BAD602',
    name: 'Machine Learning',
    sem: 6,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Decision Trees & Statistical Learning', desc: 'Hypothesis spaces, entropy, and cross-validation.' },
      { unit: 2, name: 'Regression, SVM & Probabilistic Models', desc: 'Linear/logistic regression, Naive Bayes, and kernels.' },
      { unit: 3, name: 'Clustering & Ensemble Architectures', desc: 'k-Means, bagging, boosting, and evaluation.' },
    ],
  },
  {
    code: 'BAD701',
    name: 'Deep Learning & Reinforcement Learning',
    sem: 7,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Neural Architectures & CNNs', desc: 'Backpropagation, optimization, and convolutional layers.' },
      { unit: 2, name: 'Sequence Models & Transformers', desc: 'LSTMs, self-attention, and generative architectures.' },
      { unit: 3, name: 'Reinforcement Learning & Policy Optimization', desc: 'MDPs, Q-learning, and deep policy gradients.' },
    ],
  },
  {
    code: 'BAD702',
    name: 'Statistical Machine Learning for Data Science',
    sem: 7,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Bayesian Inference & Graphical Models', desc: 'Posterior estimation, MCMC, and belief networks.' },
      { unit: 2, name: 'Non-Parametric Methods & Regularization', desc: 'Ridge, Lasso, splines, and kernel density estimation.' },
      { unit: 3, name: 'Dimensionality Reduction & Causal Modeling', desc: 'PCA, SVD, factor analysis, and statistical testing.' },
    ],
  },
  {
    code: 'BAD703',
    name: 'Data Security & Privacy',
    sem: 7,
    credits: 4,
    category: 'Core',
    type: 'Theory',
    topics: [
      { unit: 1, name: 'Cryptographic Foundations & Access Policies', desc: 'Encryption standards, key management, and zero-trust.' },
      { unit: 2, name: 'Anonymization & Differential Privacy', desc: 'k-anonymity, privacy budgets, and synthetic data.' },
      { unit: 3, name: 'Secure Data Pipelines & Governance', desc: 'GDPR/DPDP compliance, audit logging, and adversarial defense.' },
    ],
  },
  {
    code: 'BAD801A',
    name: 'Responsible AI & Data Governance',
    sem: 8,
    credits: 3,
    category: 'Professional Elective',
    type: 'Elective',
    reviewNote: 'VTU 2022 Sem 8 AI & DS elective slot.',
    topics: [
      { unit: 1, name: 'Algorithmic Fairness & Bias Auditing', desc: 'Demographic parity, equalized odds, and counterfactual testing.' },
      { unit: 2, name: 'Explainable AI & Model Cards', desc: 'SHAP, LIME, saliency maps, and lineage documentation.' },
      { unit: 3, name: 'Enterprise Data Governance & Compliance', desc: 'Data stewardship, retention policies, and model risk oversight.' },
    ],
  },
  {
    code: 'BAD803',
    name: 'Internship (Industry / Research)',
    sem: 8,
    credits: 10,
    category: 'Project',
    type: 'Project',
    reviewNote: 'VTU 2022 Sem 8 AI & DS internship structure (BAD803).',
    topics: [
      { unit: 1, name: 'Data Science Industry Onboarding', desc: 'Production analytics pipelines and problem formulation.' },
      { unit: 2, name: 'Applied ML & Data Engineering Execution', desc: '14–20 weeks industry/research execution.' },
      { unit: 3, name: 'Technical Dissertation & Defense', desc: 'Outcome report and external evaluation.' },
    ],
  },
];

// Official VTU 2022 Semesters 3–8 for ISE (shares BCS core per VTU 2022 Computing Stream; BIS electives flagged)
const ISE_SEM3_8: VtuCourseDef[] = CSE_SEM3_8.map((c) => ({
  ...c,
  reviewNote:
    c.sem >= 6
      ? `VTU 2022 ISE shares common computing core (${c.code}); confirm institution-specific BIS professional/open electives.`
      : c.reviewNote,
}));

export function ensureVTU2022CurriculumAndDemoData(
  targetDb: Database.Database,
  opts: {
    recalculateRecord: (
      studentId: number,
      subjectId: number,
      semesterId: number,
      academicYearId: number,
      attemptNumber?: number
    ) => RecalculationResult;
    hashPassword: (password: string) => string;
    logActivity: (
      userId: number | null,
      actorName: string,
      actorRole: string,
      action: string,
      details: string
    ) => void;
    syncStudentEnrollments: (studentId: number, target?: Database.Database) => void;
    ensurePhase6Structure: (target?: Database.Database) => void;
  }
): {
  seededNow: boolean;
  subjectsAddedByDept: Record<string, Record<number, number>>;
  studentsAddedBySem: Record<number, number>;
  flagsLogged: number;
} {
  // Check comprehensive idempotency marker: schema, 40 faculty, 200+ students, Sem 8 BAD803/BEI803, and <=10 workload cap
  const hasBmate = targetDb.prepare("SELECT id FROM subjects WHERE code = 'BMATE101' LIMIT 1").get();
  const hasBei803 = targetDb.prepare("SELECT id FROM subjects WHERE code = 'BEI803' LIMIT 1").get();
  const hasBad803 = targetDb.prepare("SELECT id FROM subjects WHERE code = 'BAD803' LIMIT 1").get();
  const hasSem1Stu = targetDb.prepare("SELECT id FROM students WHERE usn LIKE '1LP26%' LIMIT 1").get();
  const hasSem8Stu = targetDb.prepare("SELECT id FROM students WHERE usn LIKE '1LP23%' LIMIT 1").get();
  const facCount = (targetDb.prepare('SELECT COUNT(*) as c FROM faculty').get() as { c: number }).c;
  const stuCount = (targetDb.prepare('SELECT COUNT(*) as c FROM students').get() as { c: number }).c;
  const overloadedRow = targetDb
    .prepare(
      `SELECT COUNT(DISTINCT subject_id) as cnt
       FROM faculty_subjects
       WHERE COALESCE(status, 'Active') = 'Active'
       GROUP BY faculty_id
       HAVING cnt > 10
       LIMIT 1`
    )
    .get() as { cnt: number } | undefined;
  const unassignedCoreRow = targetDb
    .prepare(
      `SELECT sub.id
       FROM subjects sub
       WHERE COALESCE(sub.status, 'Active') = 'Active'
         AND COALESCE(sub.subject_category, 'Core') = 'Core'
         AND NOT EXISTS (
           SELECT 1 FROM faculty_subjects fs
           WHERE fs.subject_id = sub.id AND COALESCE(fs.status, 'Active') = 'Active'
         )
       LIMIT 1`
    )
    .get() as { id: number } | undefined;

  if (
    hasBmate &&
    hasBei803 &&
    hasBad803 &&
    hasSem1Stu &&
    hasSem8Stu &&
    facCount >= 38 &&
    stuCount >= 200 &&
    !overloadedRow &&
    !unassignedCoreRow
  ) {
    return { seededNow: false, subjectsAddedByDept: {}, studentsAddedBySem: {}, flagsLogged: 0 };
  }

  const subjectsAddedByDept: Record<string, Record<number, number>> = {};
  const studentsAddedBySem: Record<number, number> = {};
  let flagsLogged = 0;

  const logFlag = (tableName: string, recordId: number | null, issueType: string, details: string) => {
    const exists = targetDb.prepare(`
      SELECT id FROM migration_review_flags
      WHERE table_name = ? AND COALESCE(record_id, -1) = COALESCE(?, -1) AND issue_type = ? AND details = ?
      LIMIT 1
    `).get(tableName, recordId, issueType, details) as { id: number } | undefined;
    if (!exists) {
      targetDb.prepare(`
        INSERT INTO migration_review_flags (table_name, record_id, issue_type, details)
        VALUES (?, ?, ?, ?)
      `).run(tableName, recordId, issueType, details);
      flagsLogged++;
    }
  };

  const tx = targetDb.transaction(() => {
    // 1. Ensure 6 Departments exist (preserve existing CSE, AIDS, ECE, ISE + add AIML, ICE)
    const upsertDept = (code: string, name: string, headName: string): number => {
      const existing = targetDb.prepare('SELECT id FROM departments WHERE upper(code) = ?').get(code.toUpperCase()) as
        | { id: number }
        | undefined;
      if (existing) return existing.id;
      return Number(
        targetDb.prepare('INSERT INTO departments (code, name, head_name) VALUES (?, ?, ?)').run(code, name, headName)
          .lastInsertRowid
      );
    };

    const deptIds: Record<string, number> = {
      CSE: upsertDept('CSE', 'Computer Science & Engineering', 'Dr. Ananya Sharma'),
      AIML: upsertDept('AIML', 'Artificial Intelligence & Machine Learning', 'Dr. S. Kavitha'),
      ECE: upsertDept('ECE', 'Electronics & Communication Engineering', 'Prof. Vikram Rao'),
      ICE: upsertDept('ICE', 'Instrumentation & Control Engineering', 'Dr. R. Subramanian'),
      AIDS: upsertDept('AIDS', 'Artificial Intelligence & Data Science', 'Dr. Meera Nair'),
      ISE: upsertDept('ISE', 'Information Science & Engineering', 'Dr. Priya Menon'),
    };

    logFlag(
      'departments',
      deptIds.ICE,
      'vtu2022_branch_verification',
      'VTU 2022 officially publishes B.E. Electronics & Instrumentation Engineering (EI / BEI). ICE Semesters 3–8 have been mapped to verified BEI courses; verify ICE-specific institution electives.'
    );
    logFlag(
      'departments',
      deptIds.AIDS,
      'vtu2022_elective_verification',
      'AIDS (BAD) Semesters 3–8 verified core courses added; confirm BAD685/BAD786 project credits and Sem 8 BAD801A elective mapping per college circular.'
    );
    logFlag(
      'departments',
      deptIds.ISE,
      'vtu2022_elective_verification',
      'ISE shares VTU 2022 computing core (BCS301–BCS803); review and assign institution-specific BIS professional/open electives in Curriculum Offerings.'
    );

    // 2. Map Semester IDs (1..8) and Academic Year IDs
    const semRows = targetDb.prepare('SELECT id, number, academic_year_id FROM semesters ORDER BY number ASC').all() as Array<{
      id: number;
      number: number;
      academic_year_id: number;
    }>;
    const semIdByNum: Record<number, number> = {};
    const semYearByNum: Record<number, number> = {};
    for (const s of semRows) {
      semIdByNum[s.number] = s.id;
      semYearByNum[s.number] = s.academic_year_id;
    }

    // 3. Ensure 40 Department-Wise Faculty with Designation & Specialization
    const facHash = opts.hashPassword('Faculty@123');
    interface FacultySeedDef {
      empId: string;
      email: string;
      name: string;
      deptCode: string;
      desig: string;
      spec: string;
      availableOnly?: boolean;
    }

    const facultyRoster: FacultySeedDef[] = [
      // CSE (8 faculty — 7 teaching, 1 available)
      { empId: 'FAC001', email: 'faculty@learnpredict.com', name: 'Dr. Ananya Sharma', deptCode: 'CSE', desig: 'Associate Professor', spec: 'Machine Learning, Data Structures, Algorithms, Database Systems' },
      { empId: 'FAC002', email: 'rajesh.kumar@learnpredict.com', name: 'Prof. Rajesh Kumar', deptCode: 'CSE', desig: 'Assistant Professor', spec: 'Operating Systems, Cloud Computing, Computer Programming, C Programming' },
      { empId: 'FAC009', email: 'deepak.kulkarni@learnpredict.com', name: 'Dr. Deepak Kulkarni', deptCode: 'CSE', desig: 'Professor', spec: 'Mathematics, Discrete Mathematical Structures, Theory of Computation, Graph Algorithms' },
      { empId: 'FAC010', email: 'sneha.deshpande@learnpredict.com', name: 'Prof. Sneha Deshpande', deptCode: 'CSE', desig: 'Associate Professor', spec: 'Database Management Systems, Software Engineering, Full-Stack Web, Java OOP' },
      { empId: 'FAC011', email: 'raghavendra.bhat@learnpredict.com', name: 'Dr. Raghavendra Bhat', deptCode: 'CSE', desig: 'Senior Assistant Professor', spec: 'Computer Networks, Cryptography, Network Security, Cybersecurity' },
      { empId: 'FAC012', email: 'nandini.rao@learnpredict.com', name: 'Prof. Nandini Rao', deptCode: 'CSE', desig: 'Assistant Professor', spec: 'Digital Design, Microcontrollers, Computer Organization, Physics, Electronics' },
      { empId: 'FAC013', email: 'vinay.hegde@learnpredict.com', name: 'Dr. Vinay Hegde', deptCode: 'CSE', desig: 'Associate Professor', spec: 'Parallel Computing, Data Structures, Python, Engineering Chemistry, Project' },
      { empId: 'FAC014', email: 'kavya.shetty@learnpredict.com', name: 'Prof. Kavya Shetty', deptCode: 'CSE', desig: 'Assistant Professor', spec: 'Quantum Computing & Edge AI', availableOnly: true },

      // AIML (6 faculty — 5 teaching, 1 available)
      { empId: 'FAC007', email: 'kavitha.s@learnpredict.com', name: 'Dr. S. Kavitha', deptCode: 'AIML', desig: 'Professor & HOD', spec: 'Machine Learning, Deep Learning, Reinforcement Learning, Project' },
      { empId: 'FAC015', email: 'arvind.narayan@learnpredict.com', name: 'Dr. Arvind Narayan', deptCode: 'AIML', desig: 'Associate Professor', spec: 'Artificial Intelligence, Natural Language Processing, Theory of Computation' },
      { empId: 'FAC016', email: 'meenakshi.iyer@learnpredict.com', name: 'Prof. Meenakshi Iyer', deptCode: 'AIML', desig: 'Assistant Professor', spec: 'Mathematics for AI, Data Visualization, Database Management Systems, Chemistry' },
      { empId: 'FAC017', email: 'harish.menon@learnpredict.com', name: 'Dr. Harish Menon', deptCode: 'AIML', desig: 'Senior Assistant Professor', spec: 'Operating Systems, Analysis Design Algorithms, Computer Networks, Digital Design' },
      { empId: 'FAC018', email: 'pooja.verma@learnpredict.com', name: 'Prof. Pooja Verma', deptCode: 'AIML', desig: 'Assistant Professor', spec: 'Data Structures, Programming in C, Python, Data Security, Physics, Electronics' },
      { empId: 'FAC019', email: 'vivek.joshi@learnpredict.com', name: 'Dr. Vivek Joshi', deptCode: 'AIML', desig: 'Assistant Professor', spec: 'Generative AI & Computer Vision', availableOnly: true },

      // ECE (7 faculty — 6 teaching, 1 available)
      { empId: 'FAC004', email: 'vikram.rao@learnpredict.com', name: 'Prof. Vikram Rao', deptCode: 'ECE', desig: 'Associate Professor', spec: 'Digital Signal Processing, Signals and Systems, VLSI Design, Project' },
      { empId: 'FAC020', email: 'suresh.babu@learnpredict.com', name: 'Dr. Suresh Babu', deptCode: 'ECE', desig: 'Professor', spec: 'Communication Systems, Wireless Communication, Microwaves, Antennas, Optical' },
      { empId: 'FAC021', email: 'divya.kamat@learnpredict.com', name: 'Prof. Divya Kamat', deptCode: 'ECE', desig: 'Assistant Professor', spec: 'Analog Electronic Circuits, Electronic Devices, Network Analysis, Electrical' },
      { empId: 'FAC022', email: 'mohan.reddy@learnpredict.com', name: 'Dr. Mohan Reddy', deptCode: 'ECE', desig: 'Associate Professor', spec: 'Digital System Design, Verilog, Microcontrollers, Embedded Systems' },
      { empId: 'FAC023', email: 'anitha.shenoy@learnpredict.com', name: 'Prof. Anitha Shenoy', deptCode: 'ECE', desig: 'Senior Assistant Professor', spec: 'Control Systems, Electromagnetic Waves, Physics, Chemistry, Engineering' },
      { empId: 'FAC024', email: 'praveen.patil@learnpredict.com', name: 'Dr. Praveen Patil', deptCode: 'ECE', desig: 'Assistant Professor', spec: 'Mathematics, Programming in C, Computer Networks, Technological Innovation' },
      { empId: 'FAC025', email: 'rohini.pai@learnpredict.com', name: 'Prof. Rohini Pai', deptCode: 'ECE', desig: 'Assistant Professor', spec: 'RF Photonics & Satellite Systems', availableOnly: true },

      // ICE (6 faculty — 5 teaching, 1 available)
      { empId: 'FAC008', email: 'subramanian.r@learnpredict.com', name: 'Dr. R. Subramanian', deptCode: 'ICE', desig: 'Associate Professor', spec: 'Process Control Systems, Control Systems, PLC DCS SCADA, Project' },
      { empId: 'FAC026', email: 'mahesh.nayak@learnpredict.com', name: 'Dr. Mahesh Nayak', deptCode: 'ICE', desig: 'Professor', spec: 'Measurement and Transducers, Process Instrumentation, Lasers Optical Instrumentation' },
      { empId: 'FAC027', email: 'swathi.prabhu@learnpredict.com', name: 'Prof. Swathi Prabhu', deptCode: 'ICE', desig: 'Assistant Professor', spec: 'Analog Electronic Circuits, Signal Conditioning, Data Acquisition, Electrical' },
      { empId: 'FAC028', email: 'kiran.deshmukh@learnpredict.com', name: 'Dr. Kiran Deshmukh', deptCode: 'ICE', desig: 'Associate Professor', spec: 'Embedded Controllers, ARM Processors, Digital Design HDL, VLSI Design' },
      { empId: 'FAC029', email: 'rekha.murthy@learnpredict.com', name: 'Prof. Rekha Murthy', deptCode: 'ICE', desig: 'Assistant Professor', spec: 'Digital Signal Processing, Mathematics, Physics, Chemistry, Programming in C' },
      { empId: 'FAC030', email: 'sanjay.gowda@learnpredict.com', name: 'Dr. Sanjay Gowda', deptCode: 'ICE', desig: 'Assistant Professor', spec: 'Industrial IoT & Robotics', availableOnly: true },

      // AIDS (6 faculty — 5 teaching, 1 available)
      { empId: 'FAC003', email: 'meera.nair@learnpredict.com', name: 'Dr. Meera Nair', deptCode: 'AIDS', desig: 'Professor', spec: 'Statistical Learning, Probability, Mathematics, Deep Learning, Statistical Machine Learning' },
      { empId: 'FAC006', email: 'karthik.iyer@learnpredict.com', name: 'Prof. Karthik Iyer', deptCode: 'AIDS', desig: 'Assistant Professor', spec: 'Big Data Analytics, Data Mining, Analysis Design Algorithms, Chemistry' },
      { empId: 'FAC031', email: 'chetan.malhotra@learnpredict.com', name: 'Dr. Chetan Malhotra', deptCode: 'AIDS', desig: 'Associate Professor', spec: 'Artificial Intelligence, Machine Learning, Reinforcement Learning, Project' },
      { empId: 'FAC032', email: 'shruti.agarwal@learnpredict.com', name: 'Prof. Shruti Agarwal', deptCode: 'AIDS', desig: 'Assistant Professor', spec: 'Operating Systems, Data Structures, Digital Design, Programming in C, Physics' },
      { empId: 'FAC033', email: 'nikhil.banerjee@learnpredict.com', name: 'Dr. Nikhil Banerjee', deptCode: 'AIDS', desig: 'Senior Assistant Professor', spec: 'Computer Networks, Software Engineering, Theory of Computation, Data Security, Electronics' },
      { empId: 'FAC034', email: 'tanvi.gupta@learnpredict.com', name: 'Prof. Tanvi Gupta', deptCode: 'AIDS', desig: 'Assistant Professor', spec: 'Responsible AI & Cloud Data Pipelines', availableOnly: true },

      // ISE (7 faculty — 6 teaching, 1 available)
      { empId: 'FAC005', email: 'priya.menon@learnpredict.com', name: 'Dr. Priya Menon', deptCode: 'ISE', desig: 'Associate Professor', spec: 'Software Engineering, Database Management Systems, Theory of Computation, Project' },
      { empId: 'FAC035', email: 'siddharth.sen@learnpredict.com', name: 'Dr. Siddharth Sen', deptCode: 'ISE', desig: 'Professor', spec: 'Computer Networks, Cryptography Network Security, Parallel Computing, Full-Stack' },
      { empId: 'FAC036', email: 'aishwarya.desai@learnpredict.com', name: 'Prof. Aishwarya Desai', deptCode: 'ISE', desig: 'Assistant Professor', spec: 'Data Structures, Analysis Design Algorithms, Programming in C, Python' },
      { empId: 'FAC037', email: 'ramesh.hegde@learnpredict.com', name: 'Dr. Ramesh Hegde', deptCode: 'ISE', desig: 'Associate Professor', spec: 'Operating Systems, Digital Design, Microcontrollers, Machine Learning' },
      { empId: 'FAC038', email: 'bhavna.joshi@learnpredict.com', name: 'Prof. Bhavna Joshi', deptCode: 'ISE', desig: 'Senior Assistant Professor', spec: 'Mathematics, Discrete Mathematical Structures, Chemistry, Physics, Electronics' },
      { empId: 'FAC039', email: 'varun.kapoor@learnpredict.com', name: 'Dr. Varun Kapoor', deptCode: 'ISE', desig: 'Assistant Professor', spec: 'Web Technology, Software Engineering, Artificial Intelligence, Environmental' },
      { empId: 'FAC040', email: 'kritika.nair@learnpredict.com', name: 'Prof. Kritika Nair', deptCode: 'ISE', desig: 'Assistant Professor', spec: 'DevOps, Site Reliability & Edge Computing', availableOnly: true },
    ];

    const ensureFaculty = (def: FacultySeedDef): number => {
      const deptId = deptIds[def.deptCode];
      const existing = targetDb
        .prepare('SELECT id, specialization FROM faculty WHERE upper(employee_id) = ?')
        .get(def.empId.toUpperCase()) as { id: number; specialization?: string } | undefined;
      if (existing) {
        if (!existing.specialization) {
          targetDb
            .prepare("UPDATE faculty SET specialization = ?, updated_at = datetime('now') WHERE id = ?")
            .run(def.spec, existing.id);
        }
        return existing.id;
      }

      let userId: number;
      const existingUser = targetDb.prepare('SELECT id FROM users WHERE lower(email) = ?').get(def.email.toLowerCase()) as
        | { id: number }
        | undefined;
      if (existingUser) {
        userId = existingUser.id;
      } else {
        userId = Number(
          targetDb
            .prepare(
              `INSERT INTO users (email, password_hash, role, name, account_status, is_activated, approved_at)
               VALUES (?, ?, 'faculty', ?, 'APPROVED', 1, datetime('now'))`
            )
            .run(def.email.toLowerCase(), facHash, def.name).lastInsertRowid
        );
      }

      return Number(
        targetDb
          .prepare(
            `INSERT INTO faculty (user_id, name, employee_id, email, department_id, designation, specialization, account_status)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'APPROVED')`
          )
          .run(userId, def.name, def.empId, def.email.toLowerCase(), deptId, def.desig, def.spec).lastInsertRowid
      );
    };

    const facultyIdByEmp: Record<string, number> = {};
    const availableFacultyIds = new Set<number>();
    const teachingFacultyByDept: Record<string, Array<{ id: number; empId: string; spec: string }>> = {
      CSE: [],
      AIML: [],
      ECE: [],
      ICE: [],
      AIDS: [],
      ISE: [],
    };

    for (const def of facultyRoster) {
      const fid = ensureFaculty(def);
      facultyIdByEmp[def.empId] = fid;
      if (def.availableOnly) {
        availableFacultyIds.add(fid);
      } else {
        teachingFacultyByDept[def.deptCode].push({ id: fid, empId: def.empId, spec: def.spec });
      }
    }

    // 4. Populate Department-Wise VTU 2022 Curriculum (Semesters 1..8)
    const curriculumByDept: Record<string, VtuCourseDef[]> = {
      CSE: [...CSE_STREAM_SEM1_2, ...CSE_SEM3_8],
      AIML: [...CSE_STREAM_SEM1_2, ...AIML_SEM3_8],
      ECE: [...ECE_STREAM_SEM1_2, ...ECE_SEM3_8],
      ICE: [...ECE_STREAM_SEM1_2, ...BEI_SEM3_7_FOR_ICE],
      AIDS: [...CSE_STREAM_SEM1_2, ...AIDS_SEM3_7],
      ISE: [...CSE_STREAM_SEM1_2, ...ISE_SEM3_8],
    };

    const findSub = targetDb.prepare(`
      SELECT id FROM subjects
      WHERE code = ? AND department_id = ? AND semester_id = ? AND regulation = 'R2022' AND academic_session = '2026-27'
    `);
    const insertSub = targetDb.prepare(`
      INSERT INTO subjects (
        code, name, department_id, semester_id, credits, regulation, academic_session,
        subject_category, subject_type, effective_batch, status
      ) VALUES (?, ?, ?, ?, ?, 'R2022', '2026-27', ?, ?, ?, 'Active')
    `);
    const findTopic = targetDb.prepare('SELECT id FROM topics WHERE subject_id = ? AND unit_number = ? LIMIT 1');
    const insertTopic = targetDb.prepare(`
      INSERT INTO topics (subject_id, name, unit_number, description, department_id, semester_id)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const findCO = targetDb.prepare('SELECT id FROM course_outcomes WHERE subject_id = ? AND code = ? LIMIT 1');
    const insertCO = targetDb.prepare(`
      INSERT INTO course_outcomes (subject_id, code, description, target_threshold, target_students_pct, department_id, semester_id)
      VALUES (?, ?, ?, 60, 65, ?, ?)
    `);
    const findMapping = targetDb.prepare(
      'SELECT id FROM co_mappings WHERE co_id = ? AND topic_id = ? AND assessment_component = ? LIMIT 1'
    );
    const insertMapping = targetDb.prepare(`
      INSERT INTO co_mappings (co_id, topic_id, assessment_component, weightage, department_id, semester_id)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const findResource = targetDb.prepare('SELECT id FROM learning_resources WHERE topic_id = ? LIMIT 1');
    const insertResource = targetDb.prepare(`
      INSERT INTO learning_resources (title, department_id, subject_id, topic_id, semester_id, resource_type, description, external_url)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const batchBySem = (semNum: number) => {
      const offset = Math.max(0, Math.ceil(semNum / 2) - 1);
      const start = 2026 - offset;
      return `${start}-${start + 4}`;
    };

    // Elective/Open-Elective codes intentionally left unassigned for realistic academic workload scheduling
    const intentionalUnassignedCodes = new Set<string>([
      'BCS405A',
      'BCS801A',
      'BCS802A',
      'BAI801A',
      'BEC801A',
      'BEI801A',
      'BAD801A',
      'BPLCK105B',
    ]);

    const allCoursesForAllocation: Array<{
      subId: number;
      code: string;
      name: string;
      category: string;
      deptCode: string;
      deptId: number;
      semNum: number;
      semId: number;
      ayId: number;
    }> = [];

    for (const [deptCode, courses] of Object.entries(curriculumByDept)) {
      const deptId = deptIds[deptCode];
      subjectsAddedByDept[deptCode] = subjectsAddedByDept[deptCode] || {};

      for (const course of courses) {
        const semId = semIdByNum[course.sem];
        const ayId = semYearByNum[course.sem];
        if (!semId) continue;

        let subRow = findSub.get(course.code, deptId, semId) as { id: number } | undefined;
        let subId = subRow?.id;
        let wasInserted = false;

        if (!subId) {
          subId = Number(
            insertSub.run(
              course.code,
              course.name,
              deptId,
              semId,
              course.credits,
              course.category,
              course.type,
              batchBySem(course.sem)
            ).lastInsertRowid
          );
          wasInserted = true;
          subjectsAddedByDept[deptCode][course.sem] = (subjectsAddedByDept[deptCode][course.sem] || 0) + 1;
        }

        allCoursesForAllocation.push({
          subId,
          code: course.code,
          name: course.name,
          category: course.category,
          deptCode,
          deptId,
          semNum: course.sem,
          semId,
          ayId,
        });

        if (wasInserted && course.reviewNote) {
          logFlag('subjects', subId, 'vtu2022_syllabus_review', `${deptCode} Sem ${course.sem} ${course.code}: ${course.reviewNote}`);
        }

        // Insert Topics & COs & CO Mappings & Learning Resources
        const comps = ['IA1', 'IA2', 'Topic_Test', 'Quiz', 'Assignment'];
        const resTypes: Array<'Notes' | 'Video' | 'PDF' | 'Exercise'> = ['Notes', 'Video', 'PDF', 'Exercise'];

        course.topics.forEach((tp, idx) => {
          let tRow = findTopic.get(subId, tp.unit) as { id: number } | undefined;
          let tid = tRow?.id;
          if (!tid) {
            tid = Number(insertTopic.run(subId, tp.name, tp.unit, tp.desc, deptId, semId).lastInsertRowid);
          }

          if (!findResource.get(tid)) {
            const rType = resTypes[idx % resTypes.length];
            insertResource.run(
              `${course.code} Module ${tp.unit}: ${tp.name}`,
              deptId,
              subId,
              tid,
              semId,
              rType,
              tp.desc,
              `https://vtu.ac.in/b-e-scheme-syllabus/?q=${encodeURIComponent(course.code)}`
            );
          }

          const coCode = `CO${idx + 1}`;
          let coRow = findCO.get(subId, coCode) as { id: number } | undefined;
          let coId = coRow?.id;
          if (!coId) {
            coId = Number(
              insertCO.run(
                subId,
                coCode,
                `${course.code}: Apply principles of ${tp.name.toLowerCase()} to solve engineering problems.`,
                deptId,
                semId
              ).lastInsertRowid
            );
          }
          const comp = comps[idx % comps.length];
          if (!findMapping.get(coId, tid, comp)) {
            insertMapping.run(coId, tid, comp, 1.0, deptId, semId);
          }
        });
      }
    }

    // Propagate Phase 6 subject_masters + curriculum_offerings + offering_ids cleanly
    opts.ensurePhase6Structure(targetDb);

    // 4b. Specialization-Aware, Semester-Balanced Faculty-Subject Allocation (<=8 preferred, strictly <=10)
    // Preserve core pre-VTU subject assignments (CS301, CS401, CS501, CS502, AD401, AD501, AD601, EC401, IS401, CS101, CS201, CS701, CS801)
    // and rebalance any overloaded faculty (>8) or unassigned core VTU subjects across the 34 active teaching faculty.
    const overloadedFacultyRows = targetDb
      .prepare(
        `SELECT faculty_id, COUNT(DISTINCT subject_id) as cnt
         FROM faculty_subjects
         WHERE COALESCE(status, 'Active') = 'Active'
         GROUP BY faculty_id
         HAVING cnt > 8`
      )
      .all() as Array<{ faculty_id: number; cnt: number }>;

    if (overloadedFacultyRows.length > 0) {
      // Remove R2022 VTU-2022-code assignments (codes starting with 'B') on overloaded faculty so they get cleanly rebalanced
      for (const row of overloadedFacultyRows) {
        targetDb
          .prepare(
            `DELETE FROM faculty_subjects
             WHERE faculty_id = ?
               AND subject_id IN (SELECT id FROM subjects WHERE code LIKE 'B%')`
          )
          .run(row.faculty_id);
      }
    }

    // Remove assignments for intentionally unassigned electives so Admin Unassigned Subjects panel is populated
    const placeholdersUnassigned = Array.from(intentionalUnassignedCodes).map(() => '?').join(',');
    targetDb
      .prepare(
        `DELETE FROM faculty_subjects
         WHERE subject_id IN (SELECT id FROM subjects WHERE code IN (${placeholdersUnassigned}))`
      )
      .run(...Array.from(intentionalUnassignedCodes));

    // Also clear any accidental assignments on reserved Available Faculty
    if (availableFacultyIds.size > 0) {
      const availIds = Array.from(availableFacultyIds);
      const phAvail = availIds.map(() => '?').join(',');
      targetDb.prepare(`DELETE FROM faculty_subjects WHERE faculty_id IN (${phAvail})`).run(...availIds);
    }

    // Build live faculty load map across ALL active faculty_subjects rows
    const loadByFaculty = new Map<number, Set<number>>();
    const semLoadByFaculty = new Map<number, Set<number>>();
    const existingLinks = targetDb
      .prepare(
        `SELECT fs.faculty_id, fs.subject_id, COALESCE(fs.semester_id, sub.semester_id) as semester_id
         FROM faculty_subjects fs
         JOIN subjects sub ON sub.id = fs.subject_id
         WHERE COALESCE(fs.status, 'Active') = 'Active'`
      )
      .all() as Array<{ faculty_id: number; subject_id: number; semester_id: number }>;

    for (const lk of existingLinks) {
      const sSet = loadByFaculty.get(lk.faculty_id) || new Set<number>();
      sSet.add(lk.subject_id);
      loadByFaculty.set(lk.faculty_id, sSet);
      const semSet = semLoadByFaculty.get(lk.faculty_id) || new Set<number>();
      semSet.add(lk.semester_id);
      semLoadByFaculty.set(lk.faculty_id, semSet);
    }

    const insertFacSub = targetDb.prepare(`
      INSERT OR IGNORE INTO faculty_subjects (
        faculty_id, subject_id, department_id, semester_id, academic_year_id, offering_id, academic_session, section, status
      ) VALUES (?, ?, ?, ?, ?, ?, '2026-27', 'ALL', 'Active')
    `);
    const getOfferingId = targetDb.prepare('SELECT id FROM curriculum_offerings WHERE subject_id = ? LIMIT 1');

    const tokenize = (text: string): Set<string> =>
      new Set(
        text
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length >= 3)
      );

    // Include any pre-existing/legacy active subjects not yet in allCoursesForAllocation (e.g., CS301, CS401)
    const trackedSubIds = new Set(allCoursesForAllocation.map((c) => c.subId));
    const extraSubjects = targetDb
      .prepare(
        `SELECT sub.id as subId, sub.code, sub.name,
                COALESCE(NULLIF(sub.subject_category, ''), 'Core') as category,
                d.code as deptCode, sub.department_id as deptId,
                sem.number as semNum, sub.semester_id as semId, sem.academic_year_id as ayId
         FROM subjects sub
         JOIN departments d ON d.id = sub.department_id
         JOIN semesters sem ON sem.id = sub.semester_id
         WHERE COALESCE(sub.status, 'Active') = 'Active'`
      )
      .all() as typeof allCoursesForAllocation;
    for (const es of extraSubjects) {
      if (!trackedSubIds.has(es.subId)) {
        allCoursesForAllocation.push(es);
        trackedSubIds.add(es.subId);
      }
    }

    for (const c of allCoursesForAllocation) {
      if (intentionalUnassignedCodes.has(c.code)) continue;

      const alreadyAssigned = targetDb
        .prepare("SELECT 1 FROM faculty_subjects WHERE subject_id = ? AND COALESCE(status, 'Active') = 'Active' LIMIT 1")
        .get(c.subId);
      if (alreadyAssigned) continue;

      const deptCandidates = teachingFacultyByDept[c.deptCode] || [];
      const subTokens = tokenize(`${c.name} ${c.category}`);

      // Prefer candidates strictly under 8; only fall back to <10 if every candidate in dept reached 8
      const underPreferred = deptCandidates.filter((cand) => (loadByFaculty.get(cand.id)?.size ?? 0) < 8);
      const pool =
        underPreferred.length > 0
          ? underPreferred
          : deptCandidates.filter((cand) => (loadByFaculty.get(cand.id)?.size ?? 0) < 10);

      if (pool.length === 0) continue;

      let bestCand = pool[0];
      let bestScore = -Infinity;

      for (const cand of pool) {
        const specTokens = tokenize(cand.spec);
        let overlap = 0;
        for (const t of subTokens) {
          if (specTokens.has(t)) overlap++;
        }
        const totalLoad = loadByFaculty.get(cand.id)?.size ?? 0;
        const hasSameSem = semLoadByFaculty.get(cand.id)?.has(c.semId) ?? false;

        // Strongly prefer no duplicate subject in same semester, specialization match, and even workload balance
        const score = overlap * 100 - (hasSameSem ? 60 : 0) - totalLoad * 18;
        if (score > bestScore) {
          bestScore = score;
          bestCand = cand;
        }
      }

      const offRow = getOfferingId.get(c.subId) as { id: number } | undefined;
      insertFacSub.run(bestCand.id, c.subId, c.deptId, c.semId, c.ayId, offRow?.id ?? null);

      const sSet = loadByFaculty.get(bestCand.id) || new Set<number>();
      sSet.add(c.subId);
      loadByFaculty.set(bestCand.id, sSet);
      const semSet = semLoadByFaculty.get(bestCand.id) || new Set<number>();
      semSet.add(c.semId);
      semLoadByFaculty.set(bestCand.id, semSet);
    }

    // 5. Seed Realistic 8-Semester Demo Students across ALL 6 Departments & ALL 8 Semesters (220+ Total, incl. 0-mark Sem 1 & 2)
    const studentHash = opts.hashPassword('Student@123');
    const demoFirstNames = [
      'Aadhya', 'Reyansh', 'Saanvi', 'Vihaan', 'Anika', 'Shaurya', 'Ira', 'Advait',
      'Myra', 'Kabir', 'Pari', 'Atharv', 'Navya', 'Ishaan', 'Tara', 'Rudra',
      'Kiara', 'Arnav', 'Rhea', 'Darsh', 'Zoya', 'Krish', 'Nitya', 'Yuvraj',
      'Mehek', 'Raghav', 'Trisha', 'Ayaan', 'Suhani', 'Lakshay', 'Vanya', 'Pratik',
      'Niharika', 'Samarth', 'Charvi', 'Harshil', 'Anvi', 'Tejas', 'Esha', 'Naman',
      'Kriti', 'Devansh', 'Avni', 'Siddhant', 'Mahi', 'Varad', 'Shruti', 'Riyan',
    ];
    const demoLastNames = [
      'Gowda', 'Kulkarni', 'Shetty', 'Hegde', 'Bhat', 'Rao', 'Deshpande', 'Joshi',
      'Naik', 'Patil', 'Kamat', 'Pai', 'Murthy', 'Prabhu', 'Shenoy', 'Menon',
    ];

    interface CohortSeedSpec {
      deptCode: string;
      semNum: number;
      batch: string;
      yearPrefix: string; // e.g., '26' for 1LP26...
      gradedCount: number;
      zeroMarkCount: number;
      seqOffset: number;
    }

    const demoCohortSpecs: CohortSeedSpec[] = [
      // Semester 1 (First Year — 2026-2030, includes dedicated 0-mark students!) -> 30 students
      { deptCode: 'CSE', semNum: 1, batch: '2026-2030', yearPrefix: '26', gradedCount: 4, zeroMarkCount: 3, seqOffset: 1 },
      { deptCode: 'AIML', semNum: 1, batch: '2026-2030', yearPrefix: '26', gradedCount: 3, zeroMarkCount: 2, seqOffset: 1 },
      { deptCode: 'ECE', semNum: 1, batch: '2026-2030', yearPrefix: '26', gradedCount: 3, zeroMarkCount: 2, seqOffset: 1 },
      { deptCode: 'ICE', semNum: 1, batch: '2026-2030', yearPrefix: '26', gradedCount: 2, zeroMarkCount: 2, seqOffset: 1 },
      { deptCode: 'AIDS', semNum: 1, batch: '2026-2030', yearPrefix: '26', gradedCount: 2, zeroMarkCount: 2, seqOffset: 1 },
      { deptCode: 'ISE', semNum: 1, batch: '2026-2030', yearPrefix: '26', gradedCount: 3, zeroMarkCount: 2, seqOffset: 1 },

      // Semester 2 (First Year — 2026-2030, includes dedicated 0-mark students!) -> 26 students
      { deptCode: 'CSE', semNum: 2, batch: '2026-2030', yearPrefix: '26', gradedCount: 4, zeroMarkCount: 2, seqOffset: 101 },
      { deptCode: 'AIML', semNum: 2, batch: '2026-2030', yearPrefix: '26', gradedCount: 3, zeroMarkCount: 2, seqOffset: 101 },
      { deptCode: 'ECE', semNum: 2, batch: '2026-2030', yearPrefix: '26', gradedCount: 3, zeroMarkCount: 1, seqOffset: 101 },
      { deptCode: 'ICE', semNum: 2, batch: '2026-2030', yearPrefix: '26', gradedCount: 2, zeroMarkCount: 2, seqOffset: 101 },
      { deptCode: 'AIDS', semNum: 2, batch: '2026-2030', yearPrefix: '26', gradedCount: 2, zeroMarkCount: 1, seqOffset: 101 },
      { deptCode: 'ISE', semNum: 2, batch: '2026-2030', yearPrefix: '26', gradedCount: 3, zeroMarkCount: 1, seqOffset: 101 },

      // Semester 3 (Second Year — 2025-2029) -> +25 (+6 existing CSE = 31)
      { deptCode: 'CSE', semNum: 3, batch: '2025-2029', yearPrefix: '25', gradedCount: 2, zeroMarkCount: 0, seqOffset: 1 },
      { deptCode: 'AIML', semNum: 3, batch: '2025-2029', yearPrefix: '25', gradedCount: 5, zeroMarkCount: 0, seqOffset: 1 },
      { deptCode: 'ECE', semNum: 3, batch: '2025-2029', yearPrefix: '25', gradedCount: 5, zeroMarkCount: 0, seqOffset: 1 },
      { deptCode: 'ICE', semNum: 3, batch: '2025-2029', yearPrefix: '25', gradedCount: 4, zeroMarkCount: 0, seqOffset: 1 },
      { deptCode: 'AIDS', semNum: 3, batch: '2025-2029', yearPrefix: '25', gradedCount: 4, zeroMarkCount: 0, seqOffset: 1 },
      { deptCode: 'ISE', semNum: 3, batch: '2025-2029', yearPrefix: '25', gradedCount: 5, zeroMarkCount: 0, seqOffset: 1 },

      // Semester 4 (Second Year — 2025-2029) -> +13 (+22 existing = 35)
      { deptCode: 'AIML', semNum: 4, batch: '2025-2029', yearPrefix: '25', gradedCount: 5, zeroMarkCount: 0, seqOffset: 101 },
      { deptCode: 'ECE', semNum: 4, batch: '2025-2029', yearPrefix: '25', gradedCount: 2, zeroMarkCount: 0, seqOffset: 101 },
      { deptCode: 'ICE', semNum: 4, batch: '2025-2029', yearPrefix: '25', gradedCount: 4, zeroMarkCount: 0, seqOffset: 101 },
      { deptCode: 'ISE', semNum: 4, batch: '2025-2029', yearPrefix: '25', gradedCount: 2, zeroMarkCount: 0, seqOffset: 101 },

      // Semester 5 (Third Year — 2024-2028) -> +17 (+22 existing = 39)
      { deptCode: 'AIML', semNum: 5, batch: '2024-2028', yearPrefix: '24', gradedCount: 5, zeroMarkCount: 0, seqOffset: 201 },
      { deptCode: 'ECE', semNum: 5, batch: '2024-2028', yearPrefix: '24', gradedCount: 4, zeroMarkCount: 0, seqOffset: 201 },
      { deptCode: 'ICE', semNum: 5, batch: '2024-2028', yearPrefix: '24', gradedCount: 4, zeroMarkCount: 0, seqOffset: 201 },
      { deptCode: 'ISE', semNum: 5, batch: '2024-2028', yearPrefix: '24', gradedCount: 4, zeroMarkCount: 0, seqOffset: 201 },

      // Semester 6 (Third Year — 2024-2028) -> +21 (+4 existing AIDS = 25)
      { deptCode: 'CSE', semNum: 6, batch: '2024-2028', yearPrefix: '24', gradedCount: 5, zeroMarkCount: 0, seqOffset: 301 },
      { deptCode: 'AIML', semNum: 6, batch: '2024-2028', yearPrefix: '24', gradedCount: 4, zeroMarkCount: 0, seqOffset: 301 },
      { deptCode: 'ECE', semNum: 6, batch: '2024-2028', yearPrefix: '24', gradedCount: 4, zeroMarkCount: 0, seqOffset: 301 },
      { deptCode: 'ICE', semNum: 6, batch: '2024-2028', yearPrefix: '24', gradedCount: 4, zeroMarkCount: 0, seqOffset: 301 },
      { deptCode: 'ISE', semNum: 6, batch: '2024-2028', yearPrefix: '24', gradedCount: 4, zeroMarkCount: 0, seqOffset: 301 },

      // Semester 7 (Fourth Year — 2023-2027) -> 24 students
      { deptCode: 'CSE', semNum: 7, batch: '2023-2027', yearPrefix: '23', gradedCount: 5, zeroMarkCount: 0, seqOffset: 1 },
      { deptCode: 'AIML', semNum: 7, batch: '2023-2027', yearPrefix: '23', gradedCount: 4, zeroMarkCount: 0, seqOffset: 1 },
      { deptCode: 'ECE', semNum: 7, batch: '2023-2027', yearPrefix: '23', gradedCount: 4, zeroMarkCount: 0, seqOffset: 1 },
      { deptCode: 'ICE', semNum: 7, batch: '2023-2027', yearPrefix: '23', gradedCount: 3, zeroMarkCount: 0, seqOffset: 1 },
      { deptCode: 'AIDS', semNum: 7, batch: '2023-2027', yearPrefix: '23', gradedCount: 4, zeroMarkCount: 0, seqOffset: 1 },
      { deptCode: 'ISE', semNum: 7, batch: '2023-2027', yearPrefix: '23', gradedCount: 4, zeroMarkCount: 0, seqOffset: 1 },

      // Semester 8 (Fourth Year — 2023-2027) -> 20 students
      { deptCode: 'CSE', semNum: 8, batch: '2023-2027', yearPrefix: '23', gradedCount: 4, zeroMarkCount: 0, seqOffset: 101 },
      { deptCode: 'AIML', semNum: 8, batch: '2023-2027', yearPrefix: '23', gradedCount: 3, zeroMarkCount: 0, seqOffset: 101 },
      { deptCode: 'ECE', semNum: 8, batch: '2023-2027', yearPrefix: '23', gradedCount: 3, zeroMarkCount: 0, seqOffset: 101 },
      { deptCode: 'ICE', semNum: 8, batch: '2023-2027', yearPrefix: '23', gradedCount: 3, zeroMarkCount: 0, seqOffset: 101 },
      { deptCode: 'AIDS', semNum: 8, batch: '2023-2027', yearPrefix: '23', gradedCount: 3, zeroMarkCount: 0, seqOffset: 101 },
      { deptCode: 'ISE', semNum: 8, batch: '2023-2027', yearPrefix: '23', gradedCount: 4, zeroMarkCount: 0, seqOffset: 101 },
    ];

    const usnDeptCode: Record<string, string> = {
      CSE: 'CS',
      AIML: 'AI',
      ECE: 'EC',
      ICE: 'IC',
      AIDS: 'AD',
      ISE: 'IS',
    };

    const insertAssessment = targetDb.prepare(`
      INSERT INTO assessment_records (
        student_id, subject_id, topic_id, semester_id, academic_year_id,
        department_id, offering_id, academic_session,
        ia1, ia2, quiz, assignment, topic_test, average_score, marks_obtained, max_marks, term_phase, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, '2026-27', ?, ?, ?, ?, ?, ?, ?, 100, ?, 'vtu_seed')
    `);

    let nameCursor = 0;
    const newlySeededGradedStudents: Array<{ id: number; deptCode: string; semNum: number; tier: number }> = [];

    for (const spec of demoCohortSpecs) {
      const deptId = deptIds[spec.deptCode];
      const semId = semIdByNum[spec.semNum];
      const ayId = semYearByNum[spec.semNum];
      const total = spec.gradedCount + spec.zeroMarkCount;

      for (let i = 0; i < total; i++) {
        const num = String(spec.seqOffset + i).padStart(3, '0');
        const usn = `1LP${spec.yearPrefix}${usnDeptCode[spec.deptCode]}${num}`;
        const existingStu = targetDb.prepare('SELECT id FROM students WHERE upper(usn) = ?').get(usn) as
          | { id: number }
          | undefined;
        if (existingStu) continue;

        const fName = demoFirstNames[nameCursor % demoFirstNames.length];
        const lName = demoLastNames[(nameCursor * 5 + 3) % demoLastNames.length];
        const fullName = `${fName} ${lName}`;
        const email = `${fName.toLowerCase()}.${lName.toLowerCase()}.${usn.toLowerCase()}@learnpredict.com`;
        const section = i % 3 === 0 ? 'A' : i % 3 === 1 ? 'B' : 'C';
        nameCursor++;

        let uid: number;
        const exUser = targetDb.prepare('SELECT id FROM users WHERE lower(email) = ?').get(email) as { id: number } | undefined;
        if (exUser) {
          uid = exUser.id;
        } else {
          uid = Number(
            targetDb
              .prepare(
                `INSERT INTO users (email, password_hash, role, name, account_status, is_activated, approved_at)
                 VALUES (?, ?, 'student', ?, 'APPROVED', 1, datetime('now'))`
              )
              .run(email, studentHash, fullName).lastInsertRowid
          );
        }

        const stuId = Number(
          targetDb
            .prepare(
              `INSERT INTO students (
                 user_id, name, usn, email, department_id, semester_id, section, academic_year_id,
                 admission_batch, regulation, academic_session, enrollment_status, account_status
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'R2022', '2026-27', 'Active', 'APPROVED')`
            )
            .run(uid, fullName, usn, email, deptId, semId, section, ayId, spec.batch).lastInsertRowid
        );

        opts.syncStudentEnrollments(stuId, targetDb);
        studentsAddedBySem[spec.semNum] = (studentsAddedBySem[spec.semNum] || 0) + 1;

        if (i < spec.gradedCount) {
          const tiers = [84, 71, 57, 44];
          newlySeededGradedStudents.push({
            id: stuId,
            deptCode: spec.deptCode,
            semNum: spec.semNum,
            tier: tiers[(nameCursor + i) % tiers.length],
          });
        }
      }
    }

    // 6. Sync enrollments for existing students too so newly added VTU subjects appear cleanly
    const allStudents = targetDb.prepare('SELECT id FROM students').all() as Array<{ id: number }>;
    for (const s of allStudents) {
      opts.syncStudentEnrollments(s.id, targetDb);
    }

    // 7. Generate synthetic VTU 2022 marks + ML predictions + CO marks for newly seeded graded students
    // Only seed marks on core/lab/project subjects (skipping unassigned electives)
    const clamp = (v: number) => Math.max(22, Math.min(98, Math.round(v)));
    for (const st of newlySeededGradedStudents) {
      const deptId = deptIds[st.deptCode];
      const semId = semIdByNum[st.semNum];
      const ayId = semYearByNum[st.semNum];
      const subRows = targetDb
        .prepare(
          `SELECT s.id, co.id as offering_id
           FROM subjects s
           LEFT JOIN curriculum_offerings co ON co.subject_id = s.id
           WHERE s.department_id = ? AND s.semester_id = ? AND s.regulation = 'R2022'
             AND COALESCE(s.subject_category, 'Core') NOT LIKE '%Elective%'
             AND EXISTS (
               SELECT 1 FROM faculty_subjects fs
               WHERE fs.subject_id = s.id AND COALESCE(fs.status, 'Active') = 'Active'
             )
           ORDER BY s.credits DESC, s.code ASC
           LIMIT 4`
        )
        .all(deptId, semId) as Array<{ id: number; offering_id: number | null }>;

      for (let sIdx = 0; sIdx < subRows.length; sIdx++) {
        const sub = subRows[sIdx];
        const topics = targetDb
          .prepare('SELECT id FROM topics WHERE subject_id = ? ORDER BY unit_number ASC LIMIT 3')
          .all(sub.id) as Array<{ id: number }>;

        for (let tIdx = 0; tIdx < topics.length; tIdx++) {
          const tid = topics[tIdx].id;
          const jitter = ((st.id * 13 + sIdx * 7 + tIdx * 5) % 15) - 7;
          const base = st.tier + jitter;

          const pIa1 = clamp(base - 6);
          const pIa2 = clamp(base - 4);
          const pQuiz = clamp(base - 5);
          const pAss = clamp(base - 3);
          const pTest = clamp(base - 6);
          const pAvg = Number(((pIa1 + pIa2 + pQuiz + pAss + pTest) / 5).toFixed(1));
          insertAssessment.run(st.id, sub.id, tid, semId, ayId, deptId, sub.offering_id, pIa1, pIa2, pQuiz, pAss, pTest, pAvg, pAvg, 'Previous');

          const cIa1 = clamp(base + 1);
          const cIa2 = clamp(base - 1);
          const cQuiz = clamp(base + 2);
          const cAss = clamp(base + 4);
          const cTest = clamp(base - 2);
          const cAvg = Number(((cIa1 + cIa2 + cQuiz + cAss + cTest) / 5).toFixed(1));
          insertAssessment.run(st.id, sub.id, tid, semId, ayId, deptId, sub.offering_id, cIa1, cIa2, cQuiz, cAss, cTest, cAvg, cAvg, 'Current');
        }

        opts.recalculateRecord(st.id, sub.id, semId, ayId);
      }
    }

    // 8. Ensure CO question marks exist for any newly populated VTU subjects with graded students
    const cosWithoutQuestions = targetDb.prepare(`
      SELECT co.id as co_id, co.subject_id, co.code as co_code
      FROM course_outcomes co
      WHERE NOT EXISTS (SELECT 1 FROM co_questions q WHERE q.co_id = co.id)
        AND EXISTS (SELECT 1 FROM academic_records ar WHERE ar.subject_id = co.subject_id)
    `).all() as Array<{ co_id: number; subject_id: number; co_code: string }>;

    const insQ = targetDb.prepare(`
      INSERT OR IGNORE INTO co_questions (subject_id, co_id, question_label, assessment_component, max_marks)
      VALUES (?, ?, ?, ?, ?)
    `);
    const insM = targetDb.prepare(`
      INSERT OR IGNORE INTO co_question_marks (question_id, student_id, marks_obtained)
      VALUES (?, ?, ?)
    `);

    for (const co of cosWithoutQuestions) {
      const comp = co.co_code === 'CO1' ? 'IA1' : co.co_code === 'CO2' ? 'IA2' : 'Topic_Test';
      const qId = Number(insQ.run(co.subject_id, co.co_id, `${co.co_code}-Q1`, comp, 20).lastInsertRowid);
      if (!qId) continue;
      const recs = targetDb
        .prepare('SELECT student_id, ia1_avg, ia2_avg, topic_test_avg FROM academic_records WHERE subject_id = ?')
        .all(co.subject_id) as Array<{ student_id: number; ia1_avg: number; ia2_avg: number; topic_test_avg: number }>;
      for (const r of recs) {
        const pct = comp === 'IA1' ? r.ia1_avg : comp === 'IA2' ? r.ia2_avg : r.topic_test_avg;
        insM.run(qId, r.student_id, Number(((pct / 100) * 20).toFixed(1)));
      }
    }

    opts.logActivity(
      null,
      'System',
      'admin',
      'VTU 2022 Curriculum & 40-Faculty Workload Sync',
      'Populated VTU 2022 8-semester curriculum across 6 departments, 40 specialization-matched faculty (<=8 preferred, <=10 max), and 220+ distributed students.'
    );
  });

  tx();
  return { seededNow: true, subjectsAddedByDept, studentsAddedBySem, flagsLogged };
}
