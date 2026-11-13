import type { Catalogue, CatalogueObjective } from "./types";

/**
 * Maths catalogues written from the Department for Education's documents, which are
 * Crown copyright, used under the Open Government Licence v3.0:
 * - "National curriculum in England: mathematics programmes of study", key stage 3 (DFE-00179-2013)
 * - "Mathematics GCSE subject content and assessment objectives" (DFE-00233-2013)
 * Statements are grouped into teachable topics and reworded as learning objectives.
 * GCSE objectives marked H are the content in bold type: assessed at Higher tier only.
 */

const OGL = { name: "Open Government Licence v3.0", url: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/" };

/** An objective for every student. */
const o = (text: string): CatalogueObjective => ({ text });
/** A Higher tier only objective. */
const H = (text: string): CatalogueObjective => ({ text, higherOnly: true });

export const MATHS_KS3: Catalogue = {
  id: "maths-ks3",
  subject: "Maths",
  matches: ["maths", "math", "mathematics"],
  stage: "Key Stage 3",
  title: "Key Stage 3 Maths (national curriculum)",
  source: {
    title: "National curriculum in England: mathematics programmes of study (key stage 3)",
    publisher: "Department for Education",
    url: "https://www.gov.uk/government/publications/national-curriculum-in-england-mathematics-programmes-of-study",
  },
  licence: OGL,
  tiered: false,
  topics: [
    // Number
    {
      id: "place-value-ordering-rounding",
      strand: "Number",
      title: "Place value, ordering and rounding",
      objectives: [
        o("Use place value for decimals, measures and integers of any size"),
        o("Order positive and negative integers, decimals and fractions, using a number line"),
        o("Use the symbols =, ≠, <, >, ≤ and ≥"),
        o("Round numbers and measures to a number of decimal places or significant figures"),
        o("Estimate answers by rounding, and give possible errors as an inequality such as a < x ≤ b"),
      ],
    },
    {
      id: "factors-multiples-primes",
      strand: "Number",
      title: "Factors, multiples and primes",
      objectives: [
        o("Use the vocabulary of prime numbers, factors and multiples"),
        o("Find the highest common factor and lowest common multiple of numbers"),
        o("Write a number as a product of its prime factors using product (index) notation"),
        o("Understand that every whole number has exactly one prime factorisation"),
      ],
    },
    {
      id: "four-operations",
      strand: "Number",
      title: "Calculating with integers, decimals and fractions",
      objectives: [
        o("Add, subtract, multiply and divide integers and decimals with formal written methods"),
        o("Calculate with proper and improper fractions and mixed numbers"),
        o("Calculate with positive and negative numbers"),
        o("Use inverse operations to check and simplify calculations"),
      ],
    },
    {
      id: "order-of-operations-powers-roots",
      strand: "Number",
      title: "Order of operations, powers and roots",
      objectives: [
        o("Use the priority of operations, including brackets, powers, roots and reciprocals"),
        o("Use integer powers and their roots (square, cube and higher)"),
        o("Recognise powers of 2, 3, 4 and 5"),
        o("Tell an exact root apart from its decimal approximation"),
      ],
    },
    {
      id: "standard-form",
      strand: "Number",
      title: "Standard form",
      objectives: [
        o("Write and read numbers in standard form A × 10ⁿ, where 1 ≤ A < 10 and n is an integer"),
        o("Compare numbers written in standard form"),
      ],
    },
    {
      id: "fractions-decimals-percentages",
      strand: "Number",
      title: "Fractions, decimals and percentages",
      objectives: [
        o("Convert between terminating decimals and fractions, such as 0.375 and 3/8"),
        o("Understand a percentage as a number of parts per hundred"),
        o("Write percentages and percentage changes as fractions or decimals"),
        o("Express one quantity as a percentage of another, and compare quantities using percentages"),
        o("Work with percentages greater than 100%"),
        o("Use fractions and percentages as operators, e.g. 3/4 of 60 or 15% of £40"),
      ],
    },
    {
      id: "units-and-calculators",
      strand: "Number",
      title: "Measures and using a calculator",
      objectives: [
        o("Use standard units of mass, length, time and money, including with decimals"),
        o("Use a calculator accurately and interpret the answer sensibly"),
        o("Understand that there are infinitely many integers, rational and real numbers"),
      ],
    },
    // Algebra
    {
      id: "algebraic-notation-substitution",
      strand: "Algebra",
      title: "Algebraic notation and substitution",
      objectives: [
        o("Read and write algebraic notation such as ab, 3y, a², a/b and brackets"),
        o("Substitute numbers into expressions and formulae, including scientific formulae"),
        o("Use the words expression, equation, inequality, term and factor correctly"),
      ],
    },
    {
      id: "simplifying-expressions",
      strand: "Algebra",
      title: "Simplifying, expanding and factorising",
      objectives: [
        o("Simplify expressions by collecting like terms"),
        o("Multiply a single term over a bracket"),
        o("Factorise by taking out common factors"),
        o("Expand the product of two or more binomials, e.g. (x + 2)(x + 5)"),
      ],
    },
    {
      id: "formulae",
      strand: "Algebra",
      title: "Formulae",
      objectives: [
        o("Use standard mathematical formulae"),
        o("Rearrange a formula to change its subject"),
        o("Write expressions and formulae to model real situations"),
      ],
    },
    {
      id: "linear-equations",
      strand: "Algebra",
      title: "Solving linear equations",
      objectives: [
        o("Solve linear equations in one unknown, including ones that need rearranging"),
        o("Form an equation from a situation and solve it"),
      ],
    },
    {
      id: "coordinates-linear-graphs",
      strand: "Algebra",
      title: "Coordinates and straight-line graphs",
      objectives: [
        o("Work with coordinates in all four quadrants"),
        o("Plot graphs of linear functions"),
        o("Rearrange a linear equation into the form y = mx + c"),
        o("Find and interpret the gradient and y-intercept of a straight line"),
      ],
    },
    {
      id: "quadratic-and-other-graphs",
      strand: "Algebra",
      title: "Quadratic and other graphs",
      objectives: [
        o("Sketch and plot graphs of quadratic functions"),
        o("Use linear and quadratic graphs to estimate values and solutions"),
        o("Find approximate solutions of simultaneous linear equations from graphs"),
        o("Read approximate answers to real problems from piece-wise linear, exponential and reciprocal graphs"),
      ],
    },
    {
      id: "sequences",
      strand: "Algebra",
      title: "Sequences",
      objectives: [
        o("Generate terms of a sequence from a term-to-term or position-to-term rule"),
        o("Recognise arithmetic sequences and find their nth term"),
        o("Recognise geometric sequences and other special sequences"),
      ],
    },
    // Ratio, proportion and rates of change
    {
      id: "ratio",
      strand: "Ratio, proportion and rates of change",
      title: "Ratio",
      objectives: [
        o("Use ratio notation and simplify ratios"),
        o("Divide a quantity in a given part:part or part:whole ratio"),
        o("Express one quantity as a fraction of another, including fractions greater than 1"),
        o("Express a multiplicative relationship between two quantities as a ratio or a fraction"),
        o("Link ratios to fractions and to linear functions"),
      ],
    },
    {
      id: "percentage-change-interest",
      strand: "Ratio, proportion and rates of change",
      title: "Percentage change and simple interest",
      objectives: [
        o("Calculate percentage increases and decreases"),
        o("Find the original value after a percentage change"),
        o("Calculate simple interest"),
      ],
    },
    {
      id: "direct-inverse-proportion",
      strand: "Ratio, proportion and rates of change",
      title: "Direct and inverse proportion",
      objectives: [
        o("Solve problems involving direct proportion"),
        o("Solve problems involving inverse proportion"),
        o("Represent proportion with graphs and algebra"),
      ],
    },
    {
      id: "units-scale-compound-measures",
      strand: "Ratio, proportion and rates of change",
      title: "Units, scale and compound measures",
      objectives: [
        o("Convert between related units of time, length, area, volume and mass"),
        o("Use scale factors, scale diagrams and maps"),
        o("Solve problems with compound units such as speed, unit pricing and density"),
      ],
    },
    // Geometry and measures
    {
      id: "perimeter-area",
      strand: "Geometry and measures",
      title: "Perimeter and area",
      objectives: [
        o("Calculate the area of triangles, parallelograms and trapezia"),
        o("Calculate the perimeter of 2-D shapes, including the circumference of a circle"),
        o("Calculate the area of circles and of composite shapes"),
      ],
    },
    {
      id: "volume-3d-shapes",
      strand: "Geometry and measures",
      title: "Volume and 3-D shapes",
      objectives: [
        o("Calculate the volume of cuboids and other prisms, including cylinders"),
        o("Describe the faces, edges and vertices of cubes, prisms, pyramids, cones and spheres"),
        o("Solve problems with 3-D shapes"),
      ],
    },
    {
      id: "angles",
      strand: "Geometry and measures",
      title: "Angles and parallel lines",
      objectives: [
        o("Use angles at a point, on a straight line and vertically opposite angles"),
        o("Use alternate and corresponding angles on parallel lines"),
        o("Use the angle sum of a triangle to find angle sums in any polygon"),
        o("Work out the properties of regular polygons"),
      ],
    },
    {
      id: "shapes-congruence",
      strand: "Geometry and measures",
      title: "Properties of shapes and congruence",
      objectives: [
        o("Use conventional terms: parallel, perpendicular, regular polygon, line and rotational symmetry"),
        o("Label the sides and angles of triangle ABC in the standard way"),
        o("Describe properties of triangles, quadrilaterals and circles"),
        o("Use the criteria for congruent triangles"),
      ],
    },
    {
      id: "constructions-scale-drawings",
      strand: "Geometry and measures",
      title: "Constructions and scale drawings",
      objectives: [
        o("Draw and measure lines and angles accurately"),
        o("Construct a perpendicular bisector, a perpendicular from a point and an angle bisector with ruler and compasses"),
        o("Know that the perpendicular distance is the shortest distance from a point to a line"),
        o("Draw and interpret scale drawings"),
      ],
    },
    {
      id: "transformations",
      strand: "Geometry and measures",
      title: "Transformations",
      objectives: [
        o("Translate, rotate and reflect shapes and describe the result"),
        o("Enlarge shapes to make similar shapes, with and without a grid"),
        o("Identify and construct congruent triangles"),
      ],
    },
    {
      id: "pythagoras-trigonometry",
      strand: "Geometry and measures",
      title: "Pythagoras' theorem and trigonometry",
      objectives: [
        o("Understand where Pythagoras' theorem comes from"),
        o("Use Pythagoras' theorem to find missing sides in right-angled triangles"),
        o("Use sine, cosine and tangent to find sides and angles in right-angled triangles"),
        o("Use known angle and shape facts to write simple proofs"),
      ],
    },
    // Probability
    {
      id: "probability",
      strand: "Probability",
      title: "Probability",
      objectives: [
        o("Record and analyse the results of simple probability experiments"),
        o("Use the 0 to 1 probability scale and the language of chance"),
        o("Use the fact that the probabilities of all outcomes add up to 1"),
        o("List outcomes systematically using tables, grids and Venn diagrams"),
        o("Use sample spaces to calculate theoretical probabilities of single and combined events"),
      ],
    },
    // Statistics
    {
      id: "averages-spread",
      strand: "Statistics",
      title: "Averages and spread",
      objectives: [
        o("Find the mean, median and mode of a data set"),
        o("Find the range and spot outliers"),
        o("Compare two distributions using an average and the range"),
      ],
    },
    {
      id: "charts-diagrams",
      strand: "Statistics",
      title: "Tables, charts and diagrams",
      objectives: [
        o("Construct and interpret frequency tables"),
        o("Draw and interpret bar charts, pie charts and pictograms"),
        o("Draw vertical line charts for ungrouped and grouped data"),
      ],
    },
    {
      id: "scatter-graphs",
      strand: "Statistics",
      title: "Scatter graphs",
      objectives: [o("Plot and interpret scatter graphs of two variables"), o("Describe the relationship shown by a scatter graph")],
    },
  ],
};

export const MATHS_GCSE: Catalogue = {
  id: "maths-gcse",
  subject: "Maths",
  matches: ["maths", "math", "mathematics"],
  stage: "GCSE",
  title: "GCSE Maths (DfE subject content)",
  source: {
    title: "Mathematics GCSE subject content and assessment objectives",
    publisher: "Department for Education",
    url: "https://www.gov.uk/government/publications/gcse-mathematics-subject-content-and-assessment-objectives",
  },
  licence: OGL,
  tiered: true,
  topics: [
    // Number
    {
      id: "calculating",
      strand: "Number",
      title: "Calculating with numbers",
      objectives: [
        o("Order integers, decimals and fractions and use =, ≠, <, >, ≤, ≥"),
        o("Use the four operations with integers, decimals, fractions and mixed numbers, positive and negative"),
        o("Use place value with very large and very small numbers"),
        o("Use inverse operations and the priority of operations"),
      ],
    },
    {
      id: "factors-primes-counting",
      strand: "Number",
      title: "Factors, multiples, primes and counting",
      objectives: [
        o("Use the vocabulary of primes, factors (divisors), multiples, common factors and common multiples"),
        o("Find HCF and LCM, and write numbers as products of prime factors"),
        o("Understand that every whole number has exactly one prime factorisation"),
        o("List outcomes systematically"),
        H("Use the product rule for counting"),
      ],
    },
    {
      id: "powers-roots-indices",
      strand: "Number",
      title: "Powers, roots and indices",
      objectives: [
        o("Use positive integer powers and their roots; recognise powers of 2, 3, 4 and 5"),
        o("Calculate with roots and with integer indices"),
        H("Estimate powers and roots of any positive number"),
        H("Calculate with fractional indices"),
      ],
    },
    {
      id: "exact-calculation-surds",
      strand: "Number",
      title: "Exact calculation and surds",
      objectives: [
        o("Calculate exactly with fractions and multiples of π"),
        H("Calculate exactly with surds"),
        H("Simplify surd expressions, e.g. √12 = 2√3"),
        H("Rationalise denominators"),
      ],
    },
    {
      id: "standard-form",
      strand: "Number",
      title: "Standard form",
      objectives: [o("Write, interpret and calculate with numbers in standard form A × 10ⁿ")],
    },
    {
      id: "fractions-decimals",
      strand: "Number",
      title: "Fractions and decimals",
      objectives: [
        o("Convert between terminating decimals and fractions"),
        o("Use fractions in ratio problems"),
        o("Use fractions and percentages as operators"),
        H("Convert recurring decimals to fractions and back"),
      ],
    },
    {
      id: "measures-accuracy",
      strand: "Number",
      title: "Measures, estimation and accuracy",
      objectives: [
        o("Use standard and compound units with decimal quantities"),
        o("Estimate answers and check calculations by approximation"),
        o("Round to decimal places or significant figures"),
        o("Write error intervals for rounding and truncation using inequalities"),
        o("Apply and interpret limits of accuracy"),
        H("Apply and interpret upper and lower bounds"),
      ],
    },
    // Algebra
    {
      id: "notation-substitution-proof",
      strand: "Algebra",
      title: "Algebraic notation, identities and proof",
      objectives: [
        o("Use algebraic notation and substitute into formulae"),
        o("Use the words expression, equation, formula, identity, inequality, term and factor"),
        o("Tell an equation from an identity and show that two expressions are equivalent"),
        o("Use algebra to support and construct arguments"),
        H("Construct algebraic proofs"),
      ],
    },
    {
      id: "expanding-factorising",
      strand: "Algebra",
      title: "Expanding and factorising",
      objectives: [
        o("Collect like terms, expand single brackets and take out common factors"),
        o("Expand the product of two binomials"),
        o("Factorise quadratics x² + bx + c, including the difference of two squares"),
        o("Simplify expressions using the laws of indices"),
        o("Simplify and manipulate expressions involving surds"),
        H("Expand the product of more than two binomials"),
        H("Factorise quadratics ax² + bx + c"),
        H("Simplify algebraic fractions"),
      ],
    },
    {
      id: "formulae-functions",
      strand: "Algebra",
      title: "Formulae and functions",
      objectives: [
        o("Use and rearrange formulae to change the subject"),
        o("Treat simple expressions as functions with inputs and outputs"),
        H("Find and use inverse functions"),
        H("Find and use composite functions"),
      ],
    },
    {
      id: "straight-line-graphs",
      strand: "Algebra",
      title: "Straight-line graphs",
      objectives: [
        o("Work with coordinates in all four quadrants"),
        o("Plot straight-line graphs and use y = mx + c to identify parallel lines"),
        o("Find the equation of a line through two points, or through a point with a given gradient"),
        o("Interpret gradients and intercepts graphically and algebraically"),
        H("Identify perpendicular lines from their equations"),
      ],
    },
    {
      id: "quadratic-other-graphs",
      strand: "Algebra",
      title: "Quadratic, cubic and reciprocal graphs",
      objectives: [
        o("Identify roots, intercepts and turning points of quadratic graphs"),
        o("Recognise and sketch linear, quadratic, simple cubic and reciprocal (y = 1/x) graphs"),
        o("Plot and interpret graphs in real contexts, e.g. distance, speed and acceleration"),
        H("Recognise and sketch exponential graphs y = kˣ"),
        H("Recognise and sketch y = sin x, y = cos x and y = tan x for any angle"),
        H("Sketch translations and reflections of a given function"),
      ],
    },
    {
      id: "rates-areas-under-graphs",
      strand: "Algebra",
      title: "Gradients, rates of change and areas under graphs",
      objectives: [
        o("Interpret the gradient of a straight-line graph as a rate of change"),
        H("Calculate or estimate gradients of curves and areas under graphs"),
        H("Interpret gradients and areas under distance-time, velocity-time and financial graphs"),
        H("Interpret the gradient at a point as an instantaneous rate of change (chords and tangents)"),
      ],
    },
    {
      id: "equation-of-circle",
      strand: "Algebra",
      title: "Equation of a circle",
      objectives: [
        H("Recognise and use the equation of a circle centred at the origin"),
        H("Find the equation of a tangent to a circle at a given point"),
      ],
    },
    {
      id: "linear-equations",
      strand: "Algebra",
      title: "Linear equations",
      objectives: [
        o("Solve linear equations, including with the unknown on both sides"),
        o("Find approximate solutions from a graph"),
        o("Form and solve equations from a situation, and interpret the answer"),
      ],
    },
    {
      id: "quadratic-equations",
      strand: "Algebra",
      title: "Quadratic equations",
      objectives: [
        o("Solve quadratic equations by factorising"),
        o("Find approximate solutions from a graph"),
        H("Solve quadratics that need rearranging first"),
        H("Solve quadratics by completing the square, and find turning points this way"),
        H("Solve quadratics with the quadratic formula"),
      ],
    },
    {
      id: "simultaneous-equations",
      strand: "Algebra",
      title: "Simultaneous equations",
      objectives: [
        o("Solve two linear simultaneous equations algebraically and graphically"),
        o("Form simultaneous equations from a situation and solve them"),
        H("Solve simultaneous equations where one is linear and one quadratic"),
      ],
    },
    {
      id: "inequalities",
      strand: "Algebra",
      title: "Inequalities",
      objectives: [
        o("Solve linear inequalities in one variable and show the solution on a number line"),
        H("Solve linear inequalities in two variables and show the region on a graph"),
        H("Solve quadratic inequalities in one variable"),
        H("Write solution sets using set notation"),
      ],
    },
    {
      id: "iteration",
      strand: "Algebra",
      title: "Iteration",
      objectives: [H("Find approximate solutions to equations using iteration"), H("Work with general iterative processes")],
    },
    {
      id: "sequences",
      strand: "Algebra",
      title: "Sequences",
      objectives: [
        o("Generate terms from term-to-term and position-to-term rules"),
        o("Recognise triangular, square, cube, arithmetic, Fibonacci-type, quadratic and simple geometric sequences"),
        o("Find the nth term of a linear sequence"),
        H("Find the nth term of a quadratic sequence"),
        H("Work with geometric sequences with a surd ratio and other sequences"),
      ],
    },
    // Ratio, proportion and rates of change
    {
      id: "ratio",
      strand: "Ratio, proportion and rates of change",
      title: "Ratio and proportion",
      objectives: [
        o("Use ratio notation and simplify ratios"),
        o("Divide a quantity in a given ratio and solve real problems with ratio"),
        o("Express a multiplicative relationship as a ratio or a fraction"),
        o("Understand proportion as equality of ratios, and link ratios to fractions and linear functions"),
        o("Express one quantity as a fraction of another"),
      ],
    },
    {
      id: "percentages-growth-decay",
      strand: "Ratio, proportion and rates of change",
      title: "Percentages, interest, growth and decay",
      objectives: [
        o("Understand percentages as parts per hundred, and percentage changes as fractions, decimals and multipliers"),
        o("Express one quantity as a percentage of another, compare quantities using percentages, and work with percentages over 100%"),
        o("Solve percentage increase, decrease and original value problems"),
        o("Calculate simple interest"),
        o("Solve growth and decay problems, including compound interest"),
      ],
    },
    {
      id: "direct-inverse-proportion",
      strand: "Ratio, proportion and rates of change",
      title: "Direct and inverse proportion",
      objectives: [
        o("Solve direct and inverse proportion problems, including with graphs and algebra"),
        o("Understand that X inversely proportional to Y means X is proportional to 1/Y"),
        o("Interpret equations and graphs of direct and inverse proportion"),
        H("Construct equations for direct and inverse proportion"),
      ],
    },
    {
      id: "units-compound-scale",
      strand: "Ratio, proportion and rates of change",
      title: "Units, compound measures and scale",
      objectives: [
        o("Convert between related standard units, and between compound units, in numbers and in algebra"),
        o("Use compound units such as speed, rates of pay, unit pricing, density and pressure"),
        o("Use scale factors, scale diagrams and maps"),
        o("Compare lengths, areas and volumes using ratio, linking to similarity"),
      ],
    },
    // Geometry and measures
    {
      id: "angles-polygons",
      strand: "Geometry and measures",
      title: "Angles and polygons",
      objectives: [
        o("Use angle facts at a point, on a line, and vertically opposite angles"),
        o("Use alternate and corresponding angles on parallel lines"),
        o("Use angle sums of triangles and polygons, and properties of regular polygons"),
        o("Use the properties of special quadrilaterals and triangles"),
        o("Use conventional terms and notation, including symmetry and labelling the sides and angles of triangles"),
      ],
    },
    {
      id: "constructions-loci-bearings",
      strand: "Geometry and measures",
      title: "Constructions, loci and bearings",
      objectives: [
        o("Construct perpendicular bisectors, perpendiculars and angle bisectors with ruler and compasses"),
        o("Solve loci problems"),
        o("Know that the perpendicular distance from a point to a line is the shortest distance to it"),
        o("Measure lines and angles, and use maps, scale drawings and bearings"),
        o("Draw diagrams from a written description"),
      ],
    },
    {
      id: "congruence-similarity",
      strand: "Geometry and measures",
      title: "Congruence, similarity and geometric proof",
      objectives: [
        o("Use the congruence criteria SSS, SAS, ASA and RHS"),
        o("Use congruence, similarity and angle facts to prove simple results"),
        o("Identify and construct congruent and similar shapes"),
        o("Use the relationship between lengths in similar figures"),
        H("Use the relationships between areas and volumes in similar figures"),
      ],
    },
    {
      id: "transformations",
      strand: "Geometry and measures",
      title: "Transformations",
      objectives: [
        o("Rotate, reflect, translate and enlarge shapes, including fractional scale factors"),
        o("Describe translations as 2-D vectors"),
        o("Solve geometrical problems on coordinate axes"),
        H("Enlarge shapes with negative scale factors"),
        H("Describe the changes and invariance from combinations of rotations, reflections and translations"),
      ],
    },
    {
      id: "circles",
      strand: "Geometry and measures",
      title: "Circles and circle theorems",
      objectives: [
        o("Use the parts of a circle: centre, radius, chord, diameter, circumference, tangent, arc, sector and segment"),
        H("Apply and prove the standard circle theorems"),
        H("Use circle theorems to prove related results"),
      ],
    },
    {
      id: "perimeter-area",
      strand: "Geometry and measures",
      title: "Perimeter, area, arcs and sectors",
      objectives: [
        o("Calculate the area of triangles, parallelograms and trapezia"),
        o("Use C = 2πr = πd and A = πr² for circles"),
        o("Calculate the perimeter and area of composite shapes"),
        o("Calculate arc lengths, angles and areas of sectors"),
      ],
    },
    {
      id: "volume-surface-area",
      strand: "Geometry and measures",
      title: "3-D shapes, volume and surface area",
      objectives: [
        o("Describe faces, edges and vertices of 3-D shapes"),
        o("Draw and interpret plans and elevations"),
        o("Calculate the volume of prisms and cylinders"),
        o("Calculate surface area and volume of spheres, pyramids, cones and composite solids"),
      ],
    },
    {
      id: "pythagoras-trigonometry",
      strand: "Geometry and measures",
      title: "Pythagoras' theorem and trigonometry",
      objectives: [
        o("Use Pythagoras' theorem in right-angled triangles"),
        o("Use sin, cos and tan to find lengths and angles in right-angled triangles"),
        o("Know the exact values of sin and cos for 0°, 30°, 45°, 60° and 90°, and of tan for 0°, 30°, 45° and 60°"),
        H("Use Pythagoras and trigonometry in 3-D figures"),
      ],
    },
    {
      id: "sine-cosine-rule",
      strand: "Geometry and measures",
      title: "Sine rule, cosine rule and area of any triangle",
      objectives: [
        H("Use the sine rule to find unknown sides and angles"),
        H("Use the cosine rule to find unknown sides and angles"),
        H("Use Area = ½ab sin C for any triangle"),
      ],
    },
    {
      id: "vectors",
      strand: "Geometry and measures",
      title: "Vectors",
      objectives: [
        o("Add and subtract vectors and multiply them by a scalar"),
        o("Use column vectors and vector diagrams"),
        H("Use vectors to construct geometric arguments and proofs"),
      ],
    },
    // Probability
    {
      id: "probability",
      strand: "Probability",
      title: "Probability",
      objectives: [
        o("Record results of experiments in tables and frequency trees"),
        o("Calculate expected outcomes using ideas of randomness and fairness"),
        o("Relate relative frequency to theoretical probability on the 0 to 1 scale"),
        o("Use the fact that the probabilities of exhaustive, mutually exclusive outcomes sum to 1"),
        o("Understand that larger samples give results closer to the theoretical probability"),
      ],
    },
    {
      id: "combined-events",
      strand: "Probability",
      title: "Combined events, Venn and tree diagrams",
      objectives: [
        o("List outcomes using tables, grids, Venn diagrams and tree diagrams"),
        o("Use sample spaces to calculate probabilities of combined events"),
        o("Calculate probabilities of independent and dependent events with tree diagrams"),
        H("Calculate conditional probabilities using two-way tables, tree diagrams and Venn diagrams"),
      ],
    },
    // Statistics
    {
      id: "sampling-charts",
      strand: "Statistics",
      title: "Sampling, tables and charts",
      objectives: [
        o("Infer properties of a population from a sample, knowing the limits of sampling"),
        o("Draw and interpret frequency tables, bar charts, pie charts, pictograms and vertical line charts"),
        o("Draw and interpret time series graphs"),
        H("Draw and interpret histograms with equal and unequal class widths"),
        H("Draw and interpret cumulative frequency graphs"),
      ],
    },
    {
      id: "averages-spread",
      strand: "Statistics",
      title: "Averages, spread and comparing data",
      objectives: [
        o("Find the median, mean, mode and modal class"),
        o("Find the range and consider outliers"),
        o("Compare distributions and describe a population"),
        H("Find quartiles and the interquartile range"),
        H("Draw and interpret box plots"),
      ],
    },
    {
      id: "scatter-graphs",
      strand: "Statistics",
      title: "Scatter graphs and correlation",
      objectives: [
        o("Draw and interpret scatter graphs and recognise correlation"),
        o("Know that correlation does not show causation"),
        o("Draw a line of best fit and use it to predict, knowing the dangers of extrapolation"),
      ],
    },
  ],
};
