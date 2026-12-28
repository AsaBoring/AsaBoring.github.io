// CSS build only: compiles less/hux-blog.less -> css/hux-blog.min.css
// (JS is hand-written vanilla in js/app.js; no bundler/uglify step needed)
module.exports = function (grunt) {
    grunt.initConfig({
        pkg: grunt.file.readJSON('package.json'),
        less: {
            minified: {
                options: { paths: ['less'], compress: true },
                files: { 'css/<%= pkg.name %>.min.css': 'less/<%= pkg.name %>.less' }
            }
        },
        watch: {
            less: { files: ['less/*.less'], tasks: ['less'] }
        }
    });
    grunt.loadNpmTasks('grunt-contrib-less');
    grunt.loadNpmTasks('grunt-contrib-watch');
    grunt.registerTask('default', ['less']);
};
