/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./src/index.html'],
  theme: {
    extend: {
      colors: {
        slate: {
          50: '#f5f6f8',
          100: '#eceef1',
          200: '#dcdee3',
          300: '#c4c7ce',
          400: '#9a9ea8',
          500: '#6b6f78',
          600: '#43464d',
          700: '#2e3035',
          800: '#1f2023',
          900: '#141416',
          950: '#0a0a0b',
        },
        juno: {
          300: '#ff9096',
          400: '#ff5a64',
          500: '#e0202e',
          600: '#c21824',
          700: '#9c121c',
        },
      },
    },
  },
  plugins: [],
};
