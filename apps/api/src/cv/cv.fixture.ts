// Test fixture shared by the unit specs.
import { cvContentSchema, type CvContent } from './cv.schema';

export const sample = (): CvContent => cvContentSchema.parse({
  basics: { name: 'Ayesha Rahman', headline: 'Frontend Engineer', email: 'ayesha@mail.test', phone: '+880 1711 223344', location: 'Dhaka', links: ['linkedin.com/in/ayesha'] },
  summary: 'Frontend engineer with 4 years building React and TypeScript products for fintech teams in Dhaka, focused on performance and accessible UI.',
  skills: ['Docker', 'PostgreSQL', 'React', 'TypeScript', 'Node.js', 'Figma'],
  experience: [
    { company: 'bKash', title: 'Senior Frontend Engineer', start: 'Jan 2023', end: 'Present', location: 'Dhaka', bullets: [
      'Led a team of 4 engineers to rebuild the merchant dashboard in React and TypeScript',
      'Cut page load time by 38% by splitting bundles and caching API responses',
      'Built a Node.js service that sends 2 million payment receipts per month',
      'Mentored 3 junior developers through weekly code reviews and pairing sessions',
    ] },
    { company: 'Pathao', title: 'Frontend Engineer', start: 'Mar 2020', end: 'Dec 2022', location: 'Dhaka', bullets: [
      'Shipped the rider onboarding flow used by 120,000 riders across 8 cities',
      'Designed reusable form components adopted by 5 product teams',
      'Migrated 40 legacy pages from jQuery to React with zero downtime',
    ] },
  ],
  education: [{ school: 'BUET', degree: 'BSc in Computer Science', start: '2015', end: '2019' }],
  projects: [{ name: 'Taka Tracker', link: 'github.com/ayesha/taka', bullets: ['Built an offline-first expense tracker with 2,000 monthly users'] }],
  certifications: ['AWS Certified Cloud Practitioner'],
});
